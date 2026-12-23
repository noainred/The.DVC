/**
 * vim25 SOAP collector — gathers REAL host/VM/datastore metrics that the
 * vSphere REST list endpoints do not expose (CPU/memory capacity & live usage,
 * datastore used space, per-VM usage). This is the same API (PropertyCollector)
 * that pyVmomi/govmomi-based monitoring tools use.
 *
 * Built with the standard library only: HTTP(S) via global fetch, hand-built
 * SOAP envelopes, and defensive regex parsing of the responses. TLS: restClient.js 의 vcDispatcher(vCenter 전용 로컬 —
 * 2026-10-09 S-02 부터 CA 체인 또는 장비별 승인 지문만 받는다. security/tlsTrust.js). getThumbprint(콘솔 URL 용 지문 읽기)는
 * 자격증명을 싣지 않는 probe 라 판정하지 않는다.
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { inferGpuMemGB } from '../gpu/gpuModelMem.js';
import { fetchMarked } from '../util/notSent.js';
import tls from 'node:tls';
import { config } from '../config.js';
import { loadMetricsSettings } from '../metrics/settings.js';
import { refreshVcInfo, refreshVcRest, VCINFO_BUDGET_MS, VCREST_BUDGET_MS } from '../vcinfo/collect.js';   // v2.898 vCenter 알람·작업·권한
import { parseObjectContent, xmlUnescape, snapshotInfo, effectiveRequestTimeoutMs, retrieveResultToObjectXml, returnvalBodies, returnvalBlocks, exactTagBodies, execAfter, firstTagInner, perfIdMarks } from './soapParse.js';
import { vcDispatcher, vcRequestSignal } from './restClient.js';
import { parseObjectContentAsync } from '../util/soapParsePool.js';
import { splitHostPort } from '../util/hostPort.js';   // v2.603(LEFT2603-02): IPv6 host:port 분리
import { parseEntityPerfBatchXml, summarizeVmUsage } from './perfBatch.js'; // v2.492: 다중 VM 기간 사용률(엔티티별 파싱)
import { HOST_NIC_COUNTERS, NIC_REALTIME_SAMPLES, parsePerfInstancesXml, summarizeNicPerf } from './nicPerf.js'; // v2.925(B-③) vmnic 드롭·에러

// soapParse.js로 분리된 순수 파서를 재-export(기존 import 경로 호환: 테스트가 여기서 가져옴).
export { parseObjectContent, xmlUnescape };
import { pushAll } from '../util/pushAll.js';
import { numOrNull } from '../util/numOrNull.js';   // v2.719(B1-09)
import { capStr } from '../util/capStr.js';   // v2.742(VC-06): 라이선스·확장 조회 실패 사유(원문 SOAP 응답을 붙잡지 않게)
import { refreshVmCfg, VM_CFG_BUDGET_MS } from '../vmcfg/collect.js';   // v2.697(B10)
import { vmConfigUnread } from '../inventory/guestDetail.js';
import { get as vmCfgCacheGet, checkRefUuid as vmCfgRefUuidOk } from '../vmcfg/cache.js';
import { refreshHostCfg, HOST_CFG_BUDGET_MS } from '../hostcfg/collect.js';   // v2.699(A1·A9·A11·A12)
import { get as hostCfgCacheGet } from '../hostcfg/cache.js';
import { refreshContention, CONTENTION_BUDGET_MS } from '../contention/collect.js';   // v2.706(C2·C3)
import { get as contentionGet } from '../contention/cache.js';
import { buildVmFolders } from './vmFolders.js';
import { refreshStorPath, STORPATH_BUDGET_MS, hasFcHba } from '../storpath/collect.js';   // v2.935(C-①) ESXi 경로 카운터
import { get as storPathGet } from '../storpath/cache.js';
import { dsUuidOf } from '../contention/parse.js';
import { refreshDsCfg, getDsCfg, DS_CFG_BUDGET_MS } from '../dscfg/collect.js';   // v2.700(A17)
import { refreshClusterCfg, getClusterCfg, CLUSTER_CFG_BUDGET_MS } from '../clustercfg/collect.js';   // v2.701(A6)
import { inventoryViaUpdates, updateSessionStatus } from './updateSession.js';   // v2.705(B1)
import { refreshTagInv, getTagInv, TAG_BUDGET_MS } from '../tags/collect.js';   // v2.703(A15)
import { eventDetail, detailJson } from '../vmchanges/eventDetail.js';   // v2.702(A7·A8)
import { NO_REDIRECT, refuseRedirect } from '../util/noRedirect.js';
/** v3.54: 호출별 SOAP API 판의 형식(예 '8.0.2.0') — 이 꼴이 아니면 기본 판으로 보낸다(헤더에 아무 글자나 싣지 않는다). */
const SOAP_VERSION_RE = /^\d{1,2}\.\d{1,2}\.\d{1,2}\.\d{1,2}$/;
import { vmPlacement } from './vmPlacement.js';   // v2.820: Bareos 연동 — VM 의 정확한 데이터센터·폴더 경로
import { yieldTurn } from '../util/timeSlice.js';

// 호스트 GPU 사용률 캐시(주기 throttle용). vcId → Map<hostRef, { pct, memPct, memUsedKB, tempC, at }>.
// v2.689(C-05): vCenter 별로 나눠 두고 수집마다 live ref 로 정리한다(예전 `${vcId}:${ref}` 평면 키는 지우는 곳이 없었다).
const _gpuUtilCache = new Map();

/**
 * v2.689(C-01): 캐시 값의 최대 나이. throttle 주기 사이에 마지막 값을 유지하는 것은 의도지만, 조회 실패·카운터 소실·
 * vGPU 모드 해제가 이어지는 동안 며칠 전 값이 매 수집마다 '지금 값' 으로 다시 써지던 것은 의도 밖이었다.
 * 경계 = max(주기 × 3, 15분). 넘으면 호스트에 적용하지 않는다(값 없음 — 0 으로 채우지 않는다).
 */
export const GPU_CACHE_MIN_AGE_MS = 15 * 60_000;
export function gpuCacheMaxAgeMs(intervalMs) {
  const i = Number(intervalMs);
  return Math.max(Number.isFinite(i) && i > 0 ? i * 3 : 0, GPU_CACHE_MIN_AGE_MS);
}

/** 캐시된 GPU 값을 GPU 보유 호스트에 적용한다. 낡은 항목은 적용하지 않고 센다. */
export function applyGpuUtilCache(vcId, hostByRef, now, intervalMs, store = _gpuUtilCache) {
  const inner = store.get(vcId);
  let applied = 0;
  let staleExcluded = 0;
  if (!inner) return { applied, staleExcluded };
  const maxAge = gpuCacheMaxAgeMs(intervalMs);
  for (const [ref, host] of hostByRef) {
    const e = inner.get(ref);
    if (!e || !(host.gpus || []).length) continue;
    // at 이 없거나 숫자가 아니면 나이를 알 수 없다 — 낡은 것으로 본다(NaN 비교는 거짓).
    if (!(now - Number(e.at) <= maxAge)) { staleExcluded += 1; continue; }
    applied += 1;
    if (e.pct != null) host.gpuUtilPct = e.pct;
    // v2.653: ESXi 가 준 GPU 메모리·온도(vGPU/vSGA 호스트). 게스트 수집이 없어도 호스트 값이 채워진다.
    if (e.memPct != null) host.gpuMemUsedPct = e.memPct;
    if (e.memUsedKB != null) host.gpuMemUsedMB = Math.round(e.memUsedKB / 1024);
    if (e.tempC != null) host.gpuTempC = e.tempC;
  }
  return { applied, staleExcluded };
}

/** v2.689(C-05): 그 vCenter 의 캐시를 이번 수집의 vGPU/vSGA 호스트 ref 로 좁힌다(퇴역·모드 해제 호스트 제거). */
export function pruneGpuUtilCache(vcId, liveRefs, store = _gpuUtilCache) {
  const inner = store.get(vcId);
  if (!inner) return 0;
  const live = liveRefs instanceof Set ? liveRefs : new Set(liveRefs || []);
  let removed = 0;
  for (const ref of [...inner.keys()]) {
    if (!live.has(ref)) { inner.delete(ref); removed += 1; }
  }
  if (!inner.size) store.delete(vcId);
  return removed;
}
/** 테스트 전용 */
export function _peekGpuUtilCache() { return _gpuUtilCache; }
// 수동 '지금 수집' 시 다음 수집을 강제(주기 무시). **참조 수**다(수집 작업자 1단계 점검 P-M3 · C6): 작업자 프로세스 하나가 여러 vCenter 를 동시에 수집하는데,
//   참 · 거짓 한 칸이면 빨리 끝난 vCenter 의 finally 가 꺼서 아직 수집 중인 느린 vCenter 가 강제를 놓쳤다. 켠 만큼 꺼야 꺼진다.
let _gpuForce = 0;
export function forceGpuUtilCollect() { _gpuForce += 1; }
export function clearGpuUtilForce() { _gpuForce = Math.max(0, _gpuForce - 1); }
/** 지금 강제 수집 표지가 켜져 있는가 — 수집 작업자에게 그 표지를 전달할 때 본다(collectWorker/vcenterDispatch.js). */
export function gpuUtilForced() { return _gpuForce > 0; }

/** SHA-1 thumbprint of a host's TLS cert (needed by the HTML5 web console). */
function getThumbprint(host, port = 443) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const socket = tls.connect({ host, port, rejectUnauthorized: false, servername: host, timeout: 8000 }, () => {
        const cert = socket.getPeerCertificate();
        socket.end();
        finish(cert?.fingerprint || '');
      });
      socket.on('error', () => finish(''));
      socket.on('timeout', () => { socket.destroy(); finish(''); });
    } catch { finish(''); }
  });
}

/**
 * Build VM remote-console launch URLs the way the vSphere Client does:
 *   - VMRC (desktop app):  vmrc://clone:<ticket>@<host>/?moid=<moref>
 *   - HTML5 web console:   https://<host>/ui/webconsole.html?... (clone ticket + thumbprint)
 * Uses a one-time clone ticket so no re-login is needed.
 */
export async function getVmConsole(vc, moref, vmName) {
  const hostNoScheme = vc.host.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  // v2.603(LEFT2603-02): ':' 로 자르면 IPv6(`[2001:db8::10]`)의 host 가 '[2001' 이 되어 thumbprint 를 못 얻는다.
  const hp = splitHostPort(hostNoScheme);
  const hostOnly = hp ? hp.host : hostNoScheme;
  const port = hp ? hp.port : 443;
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const ticket = await c.acquireCloneTicket();
    const serverGuid = c.sc.instanceUuid || '';
    const thumbprint = await getThumbprint(hostOnly, port);
    const vmrcUrl = `vmrc://clone:${ticket}@${hostNoScheme}/?moid=${encodeURIComponent(moref)}`;
    // webconsole.html requires ALL of: vmId, vmName, host, serverGuid,
    // sessionTicket, thumbprint, locale. A blank one triggers "Input is required".
    const webConsoleUrl = `https://${hostNoScheme}/ui/webconsole.html?vmId=${encodeURIComponent(moref)}` +
      `&vmName=${encodeURIComponent(vmName || moref)}&serverGuid=${encodeURIComponent(serverGuid)}` +
      `&locale=en_US&host=${encodeURIComponent(hostNoScheme)}&sessionTicket=${encodeURIComponent(ticket || '')}` +
      `&thumbprint=${encodeURIComponent(thumbprint)}`;
    const missing = [];
    if (!ticket) missing.push('sessionTicket');
    if (!serverGuid) missing.push('serverGuid');
    if (!thumbprint) missing.push('thumbprint');
    return {
      ok: true, vmrcUrl, webConsoleUrl,
      serverGuid, thumbprint, host: hostNoScheme,
      ticketIssued: Boolean(ticket), missing,
    };
  } finally {
    await c.logout();
  }
}

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const ENVELOPE = (body) =>
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" ` +
  `xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
  `<soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`;

/**
 * vCenter 별 perf 카운터 카탈로그 캐시(v2.447, 감사 T1) — key: vCenter id, value: { at, map }.
 * 정적 메타데이터라 TTL 을 길게 잡는다. 카탈로그가 바뀌는 유일한 경우는 vCenter 업그레이드인데,
 * 그때는 6시간 안에 자연 만료되거나 포탈 재시작으로 비워진다. 엔트리 수는 vCenter 수(≤30)로 유계.
 */
const PERF_COUNTER_CACHE = new Map();
/**
 * v2.911 — vCenter 성능 **보관 주기**(PerformanceManager.historicalInterval) 캐시(vCenter 별 · 6시간). 성능 화면이 과거 창의 롤업을 고르고
 * 슬라이더 범위를 계산하는 데 쓴다. 못 읽으면 VMware 기본값(5분/1일 · 30분/1주 · 2시간/1달 · 1일/1년 · 실시간 1시간)으로 두고 `source:'default'` 로 밝힌다.
 */
const PERF_RETENTION_CACHE = new Map();
export const PERF_RETENTION_DEFAULT = Object.freeze({ realtime: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 });
const PERF_COUNTER_TTL_MS = Math.max(60_000, envPositive(process.env.PERF_COUNTER_TTL_MS, 6 * 3_600_000));

/**
 * 4회차 R3-A: 로그아웃이 기다리는 뒷일(holdLogout)의 상한 — 뒷일이 걸려도 로그아웃(세션 정리)이 무한정 밀리지 않게.
 * 뒷일은 게스트 정리(지우기 사슬 — 호출 한두 번) 같은 짧은 것이다. 800ms 법인에서 지우기 셋이 약 2.4초 · 건별 시한은 호출하는 쪽이 정한다.
 */
export const LOGOUT_HOLD_MAX_MS = 15_000;

export class VimSoapClient {
  /** 로그아웃 전에 끝내야 하는 뒷일(프라미스) — 끝난 것은 스스로 빠진다(세션을 오래 쥐어도 쌓이지 않는다). */
  #held = new Set();
  /**
   * @param {object} vc
   * @param {{signal?: AbortSignal}} [opts] signal — 호출자의 데드라인(v2.590 — 감사 F7). 만료되면 **진행 중인
   *   SOAP 요청을 실제로 끊는다**(v2.417 규약). 예전에는 건별 `AbortSignal.timeout` 만 있어 store 의
   *   `Promise.race` 데드라인이 결과만 포기하고, 버려진 수집이 남은 왕복(건당 최대 30초 × 9회 이상)을
   *   계속 돌려 다음 주기가 같은 vCenter 에 **두 번째 세션**을 열었다.
   */
  constructor(vc, { signal = null } = {}) {
    this.vc = vc;
    this.url = `${vc.host.replace(/\/+$/, '')}/sdk`;
    this.cookie = null;
    this.sc = null; // service content refs
    this.signal = signal || null;
  }

  // v2.765(2-a): timeoutMs — 이 호출만의 건별 시한(정리 호출을 짧게). 없으면 vc.timeoutMs(기본 30초).
  // v3.54: soapVersion — 이 호출만의 vSphere API 판(예: '8.0.2.0' — guestDetailedData). 형식이 아니면 기본 판. 다른 호출은 그대로 8.0.0.1.
  async #call(body, { ignoreExternal = false, isLogin = false, timeoutMs = null, soapVersion = null } = {}) {
    const perCall = effectiveRequestTimeoutMs(this.vc?.timeoutMs, 30_000);
    const res = await fetchMarked(this.url, {   // 이미 나간 요청의 오류를 ‘보내지 않음’ 으로 읽지 않게(util/notSent.js)
      method: 'POST',
      redirect: NO_REDIRECT, // v2.620 SEC2620-01: Login 본문(비밀번호)을 3xx 로 다른 곳에 다시 보내지 않는다
      dispatcher: vcDispatcher, // vCenter 전용 TLS 정책 — 전역 디스패처 오염 제거(감사 C1/C3)
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        SOAPAction: `"urn:vim25/${typeof soapVersion === 'string' && SOAP_VERSION_RE.test(soapVersion) ? soapVersion : '8.0.0.1'}"`,
        ...(this.cookie ? { Cookie: this.cookie } : {}),
      },
      body: ENVELOPE(body),
      // v2.598 T2598-03: 옛 저장값이 2^31ms 이상이면 AbortSignal.timeout 이 1ms 가 된다 — 상한으로 자른다.
      signal: vcRequestSignal(Number(timeoutMs) > 0 ? Math.min(Number(timeoutMs), perCall) : perCall, ignoreExternal ? null : this.signal),
    });
    refuseRedirect(res, 'vCenter');
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const text = await res.text();
    if (!res.ok) {
      const fault = /<faultstring>([^<]*)<\/faultstring>/.exec(text);
      // v2.590(감사 F1): **자격증명 거부는 출처에서 못 박는다**(server/CLAUDE.md v2.541 규약).
      // vim25 의 로그인 거부는 fault 상세 타입 `InvalidLogin`(faultstring 은 'Cannot complete login due to
      // an incorrect user name or password.')이다. 이 플래그가 있어야 ① REST 폴백(같은 계정 두 번째 로그인)을
      // 막고 ② 주기 수집을 멈출 수 있다. 문구 추측이 아니라 fault 타입·HTTP 401 로만 판정한다 —
      // `NoPermission`(로그인은 됐고 권한이 없다)은 잠금 경로가 아니라 여기서 잡지 않는다.
      // HTTP 401 은 **Login 호출에서만** 자격증명 거부로 본다 — 로그인 뒤 호출의 401(세션 만료·프록시)은
      // 계정 문제가 아니라서 주기 수집을 멈추면 일시 장애가 영구 정지가 된다(authGuard 규칙 4).
      const invalidLogin = /InvalidLogin(?:Fault)?\b/.test(text) || (isLogin && res.status === 401);
      const err = new Error(invalidLogin
        ? `vCenter 인증 실패(InvalidLogin) — ${fault ? xmlUnescape(fault[1]) : `HTTP ${res.status}`}`
        : `SOAP ${res.status}: ${fault ? fault[1] : text.slice(0, 160)}`);
      if (invalidLogin) { err.authFailed = true; err.status = res.status; }
      // v2.591: fault 상세 타입을 싣는다(`<detail><XxxFault xsi:type="Xxx">`). 게스트 계정 거부(`InvalidGuestLogin`)를
      //   문구(faultstring)가 아니라 **타입으로** 가르기 위해서다 — gpu/guestops.js 가 이 값을 본다.
      // 89회차 F2: 첫 `<detail>` 뒤의 xsi:type 은 선형(execAfter — 오류 본문에 닫히지 않은 `<detail>` 이 반복되면 2차였다).
      const ft = execAfter(text, '<detail>', /xsi:type="(?:[\w-]+:)?([\w]+)"/)?.[1] || /<detail>\s*<(?:[\w-]+:)?([\w]+?)(?:Fault)?[\s>]/.exec(text)?.[1] || '';
      if (ft) err.fault = ft;
      throw err;
    }
    return text;
  }

  async retrieveServiceContent() {
    const xml = await this.#call(
      `<RetrieveServiceContent xmlns="urn:vim25"><_this type="ServiceInstance">ServiceInstance</_this></RetrieveServiceContent>`
    );
    const pick = (tag) => new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`).exec(xml)?.[1];
    // Friendly vCenter version/build/name live in <about>.
    const about = exactTagBodies(xml, '<about>', '</about>', 1)[0] || '';   // 89회차 F2: 선형
    const aboutPick = (tag) => new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`).exec(about)?.[1];
    this.sc = {
      propertyCollector: pick('propertyCollector'),
      rootFolder: pick('rootFolder'),
      viewManager: pick('viewManager'),
      sessionManager: pick('sessionManager'),
      authorizationManager: pick('authorizationManager'),   // v2.863 bareos-probe 권한 사전 점검(HasPrivilegeOnEntities)
      perfManager: pick('perfManager'),
      extensionManager: pick('extensionManager'),
      licenseManager: pick('licenseManager'),
      customFieldsManager: pick('customFieldsManager'),   // v2.703(A15): 사용자 지정 속성 정의
      guestOperationsManager: pick('guestOperationsManager'),
      eventManager: pick('eventManager'),
      taskManager: pick('taskManager'),   // v2.898 최근 작업(TaskManager.recentTask — 읽기 전용)
      version: aboutPick('version') || pick('version'),
      build: aboutPick('build') || '',
      fullName: aboutPick('fullName') || '',
      apiVersion: aboutPick('apiVersion') || '',
      instanceUuid: aboutPick('instanceUuid') || '',
    };
    if (!this.sc.propertyCollector) throw new Error('RetrieveServiceContent failed');
    return this.sc;
  }

  /** @param {{onAsk?:()=>void}} [o] onAsk — 비밀번호가 실린 Login 을 보내기 직전에 부른다(그 앞의 조회에서 끝나면 부르지 않는다 — pwrotate/chEsxi.js 가 ‘보냈는가’ 를 가른다) */
  async login({ onAsk = null } = {}) {
    if (!this.sc) await this.retrieveServiceContent();
    onAsk?.();
    await this.#call(
      `<Login xmlns="urn:vim25"><_this type="SessionManager">${this.sc.sessionManager}</_this>` +
      `<userName>${esc(this.vc.username)}</userName><password>${esc(this.vc.password)}</password></Login>`,
      { isLogin: true },
    );
  }

  /**
   * 4회차 R3-A: 이 세션으로 보내는 **뒷일**을 맡긴다 — `logout()` 은 Logout 을 보내기 전에 맡은 뒷일이 끝나기를 기다린다(LOGOUT_HOLD_MAX_MS 까지 ·
   * 기다리는 사이 새로 맡은 것도 포함). 기다리지 않는 정리 호출(게스트 지우기 사슬)이 로그아웃 뒤에 도착해 조용히 실패하고 게스트에 파일이 남던 것
   * (OS 보안 점검 Linux 63대 중 22대 · GPU 수집 주기마다 .err) — 호출처마다 기다리게 하지 않고 세션이 자기 뒷일을 끝내고 닫는다.
   * 맡긴 프라미스의 결과 · 오류는 바꾸지 않는다(그대로 돌려준다 · 이쪽에서는 삼킨다).
   * @template T @param {Promise<T>} p @returns {Promise<T>}
   */
  holdLogout(p) {
    if (!p || typeof p.then !== 'function') return p;
    const h = Promise.resolve(p).then(() => {}, () => {});
    this.#held.add(h);
    h.then(() => this.#held.delete(h));
    return p;
  }
  /** 맡은 뒷일 수(시험 · 진단). */
  heldCount() { return this.#held.size; }
  async #drainHeld(maxMs) {
    const until = Date.now() + Math.max(0, maxMs);
    while (this.#held.size) {
      const left = until - Date.now();
      if (left <= 0) return false;
      let t = null;
      const timer = new Promise((r) => { t = setTimeout(r, left); });
      try { await Promise.race([Promise.allSettled([...this.#held]), timer]); } finally { clearTimeout(t); }
    }
    return true;
  }

  async logout({ timeoutMs = null, holdMaxMs = LOGOUT_HOLD_MAX_MS } = {}) {
    // 맡은 뒷일이 먼저(R3-A) — 세션이 없어도(로그인 실패) 기다릴 것은 없다: 뒷일은 세션이 있을 때만 생긴다
    if (this.#held.size) await this.#drainHeld(holdMaxMs);
    if (!this.sc?.sessionManager) return;
    try {
      // 데드라인으로 끊긴 뒤에도 세션은 정리한다(외부 신호 무시 · 건별 시한만, v2.590) — 남기면 세션 수를 먹는다.
      await this.#call(`<Logout xmlns="urn:vim25"><_this type="SessionManager">${this.sc.sessionManager}</_this></Logout>`, { ignoreExternal: true, timeoutMs });
    } catch { /* best effort */ }
  }

  async createContainerView(types) {
    const typeXml = types.map((t) => `<type>${t}</type>`).join('');
    const xml = await this.#call(
      `<CreateContainerView xmlns="urn:vim25"><_this type="ViewManager">${this.sc.viewManager}</_this>` +
      `<container type="Folder">${this.sc.rootFolder}</container>${typeXml}<recursive>true</recursive></CreateContainerView>`
    );
    const ref = /<returnval type="ContainerView">([^<]+)<\/returnval>/.exec(xml)?.[1];
    if (!ref) throw new Error('CreateContainerView failed');
    return ref;
  }

  /**
   * v2.704(B2): 속성 조회는 RetrievePropertiesEx + ContinueRetrievePropertiesEx 로 **페이지**를 나눠 받는다(maxObjects).
   * 예전 RetrieveProperties 는 전체 인벤토리를 응답 하나(수 MB)로 받아 vCenter·포탈 양쪽에 한 번에 메모리를 썼다.
   * 결과는 같다(같은 파서 — soapParse.retrieveResultToObjectXml 가 objects 를 returnval 로 바꾼다. 테스트가 동일성을 고정).
   * 도중에 실패하면 CancelRetrievePropertiesEx 로 서버 쪽 결과 세트를 버린다(best effort). Ex 가 없는 서버(MethodNotFound)는
   * 이 클라이언트 동안 예전 방식으로 되돌린다. VC_PROPS_PAGING=false 면 예전 방식만 쓴다.
   */
  async #retrieveSpec(specSetXml, { asyncParse = false, soapVersion = null } = {}) {
    const pc = this.sc.propertyCollector;
    const parse = (xml) => (asyncParse ? parseObjectContentAsync(xml) : parseObjectContent(xml));
    const sv = soapVersion ? { soapVersion } : {};   // v3.54: 첫 요청 · 이어 받기 · 취소 · 예전 방식 모두 같은 판으로
    const legacy = async () => parse(await this.#call(`<RetrieveProperties xmlns="urn:vim25"><_this type="PropertyCollector">${pc}</_this>${specSetXml}</RetrieveProperties>`, sv));
    if (!config.vcPropsPaging || this.noRetrieveEx) return legacy();
    let first;
    try {
      first = await this.#call(`<RetrievePropertiesEx xmlns="urn:vim25"><_this type="PropertyCollector">${pc}</_this>${specSetXml}<options><maxObjects>${config.vcPropsPageSize}</maxObjects></options></RetrievePropertiesEx>`, sv);
    } catch (err) {
      if (err?.fault === 'MethodNotFound' || /RetrievePropertiesEx/.test(String(err?.message || ''))) { this.noRetrieveEx = true; return legacy(); }
      throw err;
    }
    const out = [];
    let { xml, token } = retrieveResultToObjectXml(first);
    let pages = 1;
    try {
      for (;;) {
        if (xml) pushAll(out, await parse(xml));
        if (!token) break;
        if (++pages > config.vcPropsMaxPages) throw new Error(`속성 조회 페이지가 ${config.vcPropsMaxPages}개를 넘었습니다(VC_PROPS_MAX_PAGES)`);
        const next = await this.#call(`<ContinueRetrievePropertiesEx xmlns="urn:vim25"><_this type="PropertyCollector">${pc}</_this><token>${token}</token></ContinueRetrievePropertiesEx>`, sv);
        ({ xml, token } = retrieveResultToObjectXml(next));
      }
    } catch (err) {
      if (token) {
        try { await this.#call(`<CancelRetrievePropertiesEx xmlns="urn:vim25"><_this type="PropertyCollector">${pc}</_this><token>${token}</token></CancelRetrievePropertiesEx>`, { ignoreExternal: true, ...sv }); } catch { /* best effort */ }
      }
      throw err;
    }
    this.lastRetrievePages = pages;
    return out;
  }

  /** RetrieveProperties for several types through a container view. */
  async retrieveProperties(viewRef, specs) {
    const propSets = specs.map((s) =>
      `<propSet><type>${s.type}</type>${s.paths.map((p) => `<pathSet>${p}</pathSet>`).join('')}</propSet>`
    ).join('');
    const specSet = `<specSet>${propSets}` +
      `<objectSet><obj type="ContainerView">${viewRef}</obj><skip>true</skip>` +
      `<selectSet xsi:type="TraversalSpec"><name>view</name><type>ContainerView</type><path>view</path><skip>false</skip></selectSet>` +
      `</objectSet></specSet>`;
    // 전체 인벤토리 응답의 CPU 바운드 파싱은 워커로 오프로딩(대형만, 실패 시 인라인 폴백) — 페이지마다.
    return this.#retrieveSpec(specSet, { asyncParse: true });
  }

  /** RetrieveProperties for a single managed object (no traversal). */
  async retrieveObjectProps(type, ref, paths) {
    const body =
      `<RetrieveProperties xmlns="urn:vim25"><_this type="PropertyCollector">${this.sc.propertyCollector}</_this>` +
      `<specSet><propSet><type>${type}</type>${paths.map((p) => `<pathSet>${p}</pathSet>`).join('')}</propSet>` +
      `<objectSet><obj type="${type}">${ref}</obj></objectSet></specSet></RetrieveProperties>`;
    return parseObjectContent(await this.#call(body));
  }

  /** RetrieveProperties for an explicit list of objects of one type (chunked). opts.soapVersion(v3.54) — 이 요청만의 API 판. */
  async retrieveManyObjectProps(type, refs, paths, chunk = 250, { soapVersion = null } = {}) {
    const out = [];
    for (let i = 0; i < refs.length; i += chunk) {
      const slice = refs.slice(i, i + chunk);
      const objectSets = slice.map((r) => `<objectSet><obj type="${type}">${r}</obj></objectSet>`).join('');
      const specSet = `<specSet><propSet><type>${type}</type>${paths.map((p) => `<pathSet>${p}</pathSet>`).join('')}</propSet>${objectSets}</specSet>`;
      pushAll(out, await this.#retrieveSpec(specSet, soapVersion ? { soapVersion } : {}));
    }
    return out;
  }

  /**
   * Find the counterId for power.power.average from the perf counter catalog.
   *
   * ⚠ v2.503 성능 수정: 예전에는 이 함수가 카탈로그를 **직접** 내려받아 파싱했다 — v2.447 이
   * 같은 문제를 고치며 만든 `perfCounterMap()` 캐시(vCenter별·TTL 6시간)를 쓰지 않았다.
   * 카탈로그는 응답 수백 KB(합성 실측 461KB)이고 이 함수는 **수집 주기마다 vCenter 마다** 불리므로,
   * 28 vCenter 기준 30초마다 약 13MB 를 재전송하고 그만큼 정규식 파싱을 메인 스레드에서 돌렸다
   * (전송량은 합성 응답 기준 추정 — 실제 vCenter 응답 크기는 버전·카운터 수에 따라 다르다).
   * 이제 캐시된 맵에서 키만 꺼낸다. 새 카운터를 찾는 함수를 추가할 때도 `perfCounterMap()` 을 쓸 것.
   */
  async powerCounterId() {
    if (!this.sc.perfManager) return null;
    return (await this.perfCounterMap()).get('power.power.average') || null;
  }

  /** Query real-time host power (Watts) for the given host MoRefs -> Map<ref, watts>. */
  async queryHostPower(counterId, hostRefs) {
    const out = new Map();
    if (!counterId || !hostRefs.length) return out;
    const specs = hostRefs.map((ref) =>
      `<querySpec><entity type="HostSystem">${ref}</entity><maxSample>1</maxSample>` +
      `<metricId><counterId>${counterId}</counterId><instance></instance></metricId>` +
      `<intervalId>20</intervalId></querySpec>`
    ).join('');
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${specs}</QueryPerf>`
    );
    // 89회차 F2: returnval 경계는 선형(returnvalBodies — 같은 결과).
    for (const blk of returnvalBodies(xml)) {
      const ent = /<entity type="HostSystem">([^<]+)<\/entity>/.exec(blk)?.[1];
      // 샘플값 <value>N</value> 하나를 뽑는다(형제 파서 queryHostGpuUtil/queryEntityPerf와 동일).
      // 이전의 이중 <value> 정규식은 계열 래퍼가 <value xsi:type="PerfMetricIntSeries">처럼 속성을
      // 가지는 vCenter 버전에서 매칭 실패 → 전력 0W가 되던 취약점이 있었다. maxSample=1이라 샘플은 1개.
      const val = [...blk.matchAll(/<value>(-?\d+)<\/value>/g)].pop()?.[1];
      // v2.598 VC2598-08: -1 은 vCenter 의 '그 시각 값 없음' 표식이다 — 넣으면 powerWatts=-1 이 저장·합산된다.
      if (ent && val != null && Number(val) >= 0) out.set(ent, Number(val));
    }
    return out;
  }

  /** counterId for gpu.utilization.average (호스트 GPU 사용률 %). 카탈로그 캐시 경유(v2.503 — powerCounterId 주석 참조). */
  async gpuUtilCounterId() {
    if (!this.sc.perfManager) return null;
    return (await this.perfCounterMap()).get('gpu.utilization.average') || null;
  }

  /** 호스트별 GPU 사용률(%) — instance="*"(GPU별)을 호스트 단위 평균으로. Map<ref, pct>. */
  async queryHostGpuUtil(counterId, hostRefs) {
    const out = new Map();
    if (!counterId || !hostRefs.length) return out;
    const specs = hostRefs.map((ref) =>
      `<querySpec><entity type="HostSystem">${ref}</entity><maxSample>1</maxSample>` +
      `<metricId><counterId>${counterId}</counterId><instance>*</instance></metricId>` +
      `<intervalId>20</intervalId></querySpec>`
    ).join('');
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${specs}</QueryPerf>`
    );
    // 89회차 F2: returnval 경계는 선형(returnvalBodies — 같은 결과).
    for (const blk of returnvalBodies(xml)) {
      const ent = /<entity type="HostSystem">([^<]+)<\/entity>/.exec(blk)?.[1];
      if (!ent) continue;
      const vals = [...blk.matchAll(/<value>(\d+)<\/value>/g)].map((x) => Number(x[1]));
      // vSphere percent 카운터는 1/100 퍼센트 단위(예: 3800 = 38%). ÷100 후 0~100 클램프.
      if (vals.length) out.set(ent, Math.max(0, Math.min(100, Math.round(vals.reduce((a, b) => a + b, 0) / vals.length / 100))));
    }
    return out;
  }

  /**
   * v2.653: 호스트 GPU 카운터 id 묶음 — 사용률 외에 메모리 점유(%)·메모리 사용량(KB)·온도(℃).
   * ⚠ 이름은 vSphere 성능 카운터 카탈로그의 관용 이름이다(NVIDIA vGPU 호스트 드라이버가 올린다). 이 현장 vCenter 의
   *   카탈로그에서 확인하지 못했다 — 없는 카운터는 null 이고 그 값만 비운다(0 으로 채우지 않는다).
   */
  async gpuPerfCounterIds() {
    if (!this.sc.perfManager) return {};
    const m = await this.perfCounterMap();
    return {
      util: m.get('gpu.utilization.average') || null,
      memPct: m.get('gpu.mem.usage.average') || null,
      memUsedKB: m.get('gpu.mem.used.average') || null,
      tempC: m.get('gpu.temperature.average') || null,
    };
  }

  /**
   * v2.653: 호스트별 GPU 카운터 한 번에(QueryPerf 1회). 반환 Map<ref, {util, memPct, memUsedKB, tempC}> — 값을 받은 항목만.
   *   사용률·메모리 점유는 GPU(인스턴스) 평균, 메모리 사용량은 합, 온도는 가장 뜨거운 GPU. -1(그 시각 값 없음)은 버린다.
   */
  async queryHostGpuPerf(ids, hostRefs) {
    const out = new Map();
    const want = Object.entries(ids || {}).filter(([, v]) => v != null);
    if (!want.length || !hostRefs.length) return out;
    const keyOf = new Map(want.map(([k, v]) => [String(v), k]));
    const metricIds = want.map(([, v]) => `<metricId><counterId>${v}</counterId><instance>*</instance></metricId>`).join('');
    const specs = hostRefs.map((ref) =>
      `<querySpec><entity type="HostSystem">${ref}</entity><maxSample>1</maxSample>${metricIds}<intervalId>20</intervalId></querySpec>`
    ).join('');
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${specs}</QueryPerf>`
    );
    return parseHostGpuPerf(xml, keyOf);
  }

  /**
   * Map 'group.name.rollup' -> counterId from the PerformanceManager catalog.
   *
   * v2.447(감사 T1): **vCenter 별 프로세스 캐시**를 둔다. 이 카탈로그는 vCenter 의 정적 메타데이터
   * (카운터 수백~천 개, 응답 수백 KB)인데 예전에는 지표를 볼 때마다 매번 내려받아 파싱했다.
   * `/tools/waste` 의 평균 조회는 VM 40대 × 지표 2종 = 80회 호출이라 카탈로그만 수십 MB 를
   * 반복 전송했고, 파싱(정규식 4개 × 블록 수)은 전부 메인 스레드에서 돌았다.
   * 카운터 ID 는 vCenter 를 재설치하지 않는 한 바뀌지 않으므로 TTL 6시간이면 충분하다.
   */
  async perfCounterMap() {
    if (!this.sc.perfManager) return new Map();
    const ck = `${this.vc?.id || this.vc?.host || ''}`;
    const hit = PERF_COUNTER_CACHE.get(ck);
    if (hit && Date.now() - hit.at < PERF_COUNTER_TTL_MS && hit.map.size) return hit.map;
    const objs = await this.retrieveObjectProps('PerformanceManager', this.sc.perfManager, ['perfCounter']);
    const xml = objs[0]?.props?.perfCounter || '';
    const map = new Map();
    // v2.582 ARCH-5: <level>(통계 레벨 1~4)도 함께 읽는다 — v2.510 계획 6번이 미완이었다. 예전엔 버려서 계열이 빈
    // 이유를 '레벨 문제일 가능성이 크다' 로만 말했다. 별도 맵에 두는 이유: 기존 호출부 6곳이 map.get(key) 로
    // 숫자 id 를 기대한다(값 모양을 바꾸면 전부 깨진다). perfCounterLevels() 로 꺼낸다.
    const levels = new Map();
    for (const blk of xml.split('<PerfCounterInfo').slice(1)) {
      const key = /<key>(\d+)<\/key>/.exec(blk)?.[1];
      const name = execAfter(blk, '<nameInfo>', /<key>(\w+)<\/key>/)?.[1];   // 89회차 F2: 선형
      const group = execAfter(blk, '<groupInfo>', /<key>(\w+)<\/key>/)?.[1];
      const rollup = /<rollupType>(\w+)<\/rollupType>/.exec(blk)?.[1];
      if (key && name && group && rollup) {
        const full = `${group}.${name}.${rollup}`;
        map.set(full, key);
        const lv = /<level>(\d)<\/level>/.exec(blk)?.[1];
        if (lv) levels.set(full, Number(lv));
      }
    }
    if (map.size) PERF_COUNTER_CACHE.set(ck, { at: Date.now(), map, levels });
    return map;
  }

  /** 카운터 키('group.name.rollup') → 그 vCenter 가 답한 통계 레벨(1~4). 카탈로그를 아직 안 읽었거나 <level> 이 없으면 빈 Map. */
  async perfCounterLevels() {
    await this.perfCounterMap();
    const ck = `${this.vc?.id || this.vc?.host || ''}`;
    return PERF_COUNTER_CACHE.get(ck)?.levels || new Map();
  }

  /**
   * v2.911 — 이 vCenter 의 성능 보관 주기(`historicalInterval`) → { retention:{realtime,day,week,month,year}(초), source:'vcenter'|'default' }.
   * 6시간 캐시(카운터 카탈로그와 같은 수명). 읽기 실패 · 빈 답은 기본값 + 'default' — 던지지 않는다(성능 조회가 보관 주기 때문에 실패하지 않게).
   */
  async perfRetention() {
    const ck = `${this.vc?.id || this.vc?.host || ''}`;
    const hit = PERF_RETENTION_CACHE.get(ck);
    if (hit && Date.now() - hit.at < PERF_COUNTER_TTL_MS) return hit.v;
    let v = { retention: { ...PERF_RETENTION_DEFAULT }, source: 'default' };
    try {
      if (this.sc.perfManager) {
        const objs = await this.retrieveObjectProps('PerformanceManager', this.sc.perfManager, ['historicalInterval']);
        const parsed = parseHistoricalIntervals(objs[0]?.props?.historicalInterval || '');
        if (parsed) v = { retention: { ...PERF_RETENTION_DEFAULT, ...parsed }, source: 'vcenter' };
      }
    } catch { /* 보관 주기는 보조 정보 — 기본값으로 */ }
    PERF_RETENTION_CACHE.set(ck, { at: Date.now(), v });
    return v;
  }

  /**
   * Query a perf counter time-series for one entity over the given interval.
   * intervalId: 20 (real-time), 300 (day), 1800 (week), 7200 (month), 86400 (year).
   * Returns [{ t: ISO timestamp, v: number }].
   */
  async queryEntityPerf(entityType, ref, counterId, intervalId, maxSample = 0, { startTime, endTime } = {}) {
    const spec =
      `<querySpec><entity type="${entityType}">${ref}</entity>` +
      (startTime ? `<startTime>${startTime}</startTime>` : '') +
      (endTime ? `<endTime>${endTime}</endTime>` : '') +
      (!startTime && maxSample ? `<maxSample>${maxSample}</maxSample>` : '') +
      `<metricId><counterId>${counterId}</counterId><instance></instance></metricId>` +
      `<intervalId>${intervalId}</intervalId></querySpec>`;
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${spec}</QueryPerf>`
    );
    const rv = returnvalBodies(xml, { max: 1 })[0] || '';   // 89회차 F2: 선형(첫 블록)
    const times = [...rv.matchAll(/<timestamp>([^<]+)<\/timestamp>/g)].map((m) => m[1]);
    const vals = [...rv.matchAll(/<value>(-?\d+)<\/value>/g)].map((m) => Number(m[1]));
    const n = Math.min(times.length, vals.length);
    const out = [];
    for (let i = 0; i < n; i++) out.push({ t: times[i], v: vals[i] });
    return out;
  }

  /**
   * 여러 perf 카운터를 **한 번의 QueryPerf** 로 조회한다(v2.445, 자원 축소 근거 리포트).
   * 리포트는 VM 하나에 CPU·메모리 8계열을 보는데, 계열마다 왕복하면 고RTT(800ms+) 사이트에서
   * 리포트 한 장에 6초 이상 걸린다. metricId 를 한 querySpec 에 나열하면 vCenter 가 한 응답에
   * 계열별 <value> 블록을 돌려준다. 반환: Map<counterId, [{t,v}]>. 카운터가 응답에 없으면 빈 배열.
   */
  async queryEntityPerfMulti(entityType, ref, counterIds, intervalId, { startTime, endTime, maxSample = 0 } = {}) {
    const ids = [...new Set((counterIds || []).filter(Boolean))];
    const out = new Map(ids.map((id) => [id, []]));
    if (!ids.length) return out;
    const metricIds = ids.map((id) => `<metricId><counterId>${id}</counterId><instance></instance></metricId>`).join('');
    const spec =
      `<querySpec><entity type="${entityType}">${ref}</entity>` +
      (startTime ? `<startTime>${startTime}</startTime>` : '') +
      (endTime ? `<endTime>${endTime}</endTime>` : '') +
      (!startTime && maxSample ? `<maxSample>${maxSample}</maxSample>` : '') +   // v2.911 실시간(최근 1시간 = 180점)은 단건 조회와 같은 상한
      metricIds + `<intervalId>${intervalId}</intervalId></querySpec>`;
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${spec}</QueryPerf>`
    );
    return parsePerfMultiXml(xml, ids);
  }

  /**
   * v2.925(B-③) — 한 엔티티의 카운터 여러 개를 **인스턴스별로**(instance '*') 한 번의 QueryPerf 로. 호스트 net.* 은 인스턴스가 vmnic 이름이다.
   * 반환은 parsePerfInstancesXml 모양(집계 계열 '' 은 버린다).
   */
  async queryEntityPerfInstances(entityType, ref, counterIds, intervalId, { maxSample = 0 } = {}) {
    const ids = [...new Set((counterIds || []).filter(Boolean).map(String))];
    if (!ids.length) return parsePerfInstancesXml('', []);
    const metricIds = ids.map((id) => `<metricId><counterId>${id}</counterId><instance>*</instance></metricId>`).join('');
    const spec =
      `<querySpec><entity type="${entityType}">${ref}</entity>` +
      (maxSample ? `<maxSample>${maxSample}</maxSample>` : '') +
      metricIds + `<intervalId>${intervalId}</intervalId></querySpec>`;
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${spec}</QueryPerf>`
    );
    return parsePerfInstancesXml(xml, ids);
  }

  /**
   * 다중 VM × 다중 카운터 QueryPerf(v2.492) → Map&lt;moref, Map&lt;counterId, [{t,v}]&gt;&gt;.
   *
   * querySpec 을 VM 마다 하나씩 이어 붙여 **요청 1회**로 받는다(queryHostPower 가 호스트 전력에
   * 쓰는, 운영에서 검증된 다중 엔티티 패턴). VM 1대당 로그인+조회를 반복하던 기존 경로와 달리
   * 고RTT 회선에서도 왕복 수가 VM 수에 비례하지 않는다.
   *
   * 응답은 엔티티별 `<returnval>` 로 오므로 parseEntityPerfBatchXml(전 returnval 순회)로 읽는다 —
   * 이 파일의 parsePerfMultiXml 은 첫 returnval 만 읽으므로 여기에 쓸 수 없다.
   * 호출자가 morefs 를 청크로 나눠 준다(요청 XML·응답 크기 제어).
   */
  /** 다중 엔티티 × 다중 카운터 QueryPerf(v2.494: VM 전용에서 엔티티 타입 일반화). */
  async queryEntitiesPerfBatch(entityType, counterIds, morefs, intervalId, { startTime, endTime, maxSample = 0 } = {}) {
    const ids = [...new Set((counterIds || []).filter(Boolean).map(String))];
    const refs = [...new Set((morefs || []).filter(Boolean).map(String))];
    if (!ids.length || !refs.length) return new Map();
    const metricIds = ids.map((id) => `<metricId><counterId>${id}</counterId><instance></instance></metricId>`).join('');
    const specs = refs.map((ref) =>
      `<querySpec><entity type="${entityType}">${ref}</entity>`
      + (startTime ? `<startTime>${startTime}</startTime>` : '')
      + (endTime ? `<endTime>${endTime}</endTime>` : '')
      + (maxSample > 0 ? `<maxSample>${maxSample}</maxSample>` : '')
      + metricIds + `<intervalId>${intervalId}</intervalId></querySpec>`
    ).join('');
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${specs}</QueryPerf>`
    );
    return parseEntityPerfBatchXml(xml, ids, entityType);
  }

  async queryVmsPerfBatch(counterIds, morefs, intervalId, { startTime, endTime } = {}) {
    const ids = [...new Set((counterIds || []).filter(Boolean).map(String))];
    const refs = [...new Set((morefs || []).filter(Boolean).map(String))];
    if (!ids.length || !refs.length) return new Map();
    const metricIds = ids.map((id) => `<metricId><counterId>${id}</counterId><instance></instance></metricId>`).join('');
    const specs = refs.map((ref) =>
      `<querySpec><entity type="VirtualMachine">${ref}</entity>`
      + (startTime ? `<startTime>${startTime}</startTime>` : '')
      + (endTime ? `<endTime>${endTime}</endTime>` : '')
      + metricIds + `<intervalId>${intervalId}</intervalId></querySpec>`
    ).join('');
    const xml = await this.#call(
      `<QueryPerf xmlns="urn:vim25"><_this type="PerformanceManager">${this.sc.perfManager}</_this>${specs}</QueryPerf>`
    );
    return parseEntityPerfBatchXml(xml, ids, 'VirtualMachine');
  }

  /** Installed solutions / plug-ins registered with vCenter (ExtensionManager). */
  async retrieveExtensions() {
    if (!this.sc.extensionManager) return [];
    const objs = await this.retrieveObjectProps('ExtensionManager', this.sc.extensionManager, ['extensionList']);
    const xml = objs[0]?.props?.extensionList || '';
    const out = [];
    // Array elements are named by TYPE (<Extension>), not the property name.
    for (const blk of xml.split(/<Extension(?=[ >])/).slice(1)) {
      const key = /<key>([^<]+)<\/key>/.exec(blk)?.[1];
      const version = /<version>([^<]+)<\/version>/.exec(blk)?.[1];
      const company = /<company>([^<]*)<\/company>/.exec(blk)?.[1];
      const label = /<label>([^<]*)<\/label>/.exec(blk)?.[1];
      if (key) out.push({ key, version: version || '', company: company || '', label: label || key });
    }
    return out;
  }

  /** Send a raw vim25 SOAP body (public wrapper around the internal caller). */
  // v2.598 T2598-02: ignoreExternal — 바깥 신호가 abort 된 뒤에도 정리 호출(DestroyCollector 등)은 끝까지 보낸다(logout 과 같은 규칙).
  async callRaw(body, { ignoreExternal = false, timeoutMs = null } = {}) { return this.#call(body, { ignoreExternal, timeoutMs }); }

  /** Licenses assigned in this vCenter (LicenseManager.licenses). */
  async retrieveLicenses() {
    if (!this.sc.licenseManager) return [];
    const objs = await this.retrieveObjectProps('LicenseManager', this.sc.licenseManager, ['licenses']);
    const xml = objs[0]?.props?.licenses || '';
    const out = [];
    // Array elements are typed <LicenseManagerLicenseInfo>, not the property name.
    for (const blk of xml.split(/<LicenseManagerLicenseInfo(?=[ >])/).slice(1)) {
      const name = /<name>([^<]*)<\/name>/.exec(blk)?.[1] || '';
      // v2.727(감사 C-02): <total>/<used> 는 vim25 LicenseManagerLicenseInfo 에서 optional 이다 — 태그가 없으면 '0 코어 사용' 이
      //   아니라 **모름(null)** 이다. 예전 `|| 0` 은 코어 라이선스 비교(corelicense/analyze.js)에 '보고 0' 이라는 없는 값을 넣어
      //   `reportedDiff = -licensed` 라는 거짓 차이를 만들었다. 보고된 0 은 그대로 0 이다(numOrNull — 값이 있을 때만 숫자).
      const total = numOrNull(/<total>(-?\d+)<\/total>/.exec(blk)?.[1]);
      const used = numOrNull(/<used>(-?\d+)<\/used>/.exec(blk)?.[1]);
      const key = /<licenseKey>([^<]*)<\/licenseKey>/.exec(blk)?.[1] || '';
      const edition = /<editionKey>([^<]*)<\/editionKey>/.exec(blk)?.[1] || '';
      const costUnit = /<costUnit>([^<]{0,32})<\/costUnit>/.exec(blk)?.[1] || '';   // v2.703(A13): core · cpuPackage · server …
      const props = {};
      for (const pm of blk.matchAll(/<properties>\s*<key>([^<]+)<\/key>\s*<value[^>]*>([^<]*)<\/value>/g)) props[pm[1]] = pm[2];
      out.push({
        name, total, used,
        key: key ? `${key.slice(0, 5)}-…-${key.slice(-5)}` : '',
        edition, costUnit,
        product: props.ProductName || '',
        productVersion: props.ProductVersion || '',
        expires: props.expirationDate || props.ExpirationDate || '',
      });
    }
    return out;
  }

  /** One-time clone ticket to open a VM console (VMRC / WebMKS) without re-auth. */
  async acquireCloneTicket() {
    if (!this.sc?.sessionManager) await this.retrieveServiceContent();
    const xml = await this.#call(
      `<AcquireCloneTicket xmlns="urn:vim25"><_this type="SessionManager">${this.sc.sessionManager}</_this></AcquireCloneTicket>`
    );
    return /<returnval>([^<]+)<\/returnval>/.exec(xml)?.[1] || null;
  }
}

// IPv4 helpers — collect every IPv4 a guest reports, excluding IPv6/loopback.
const isIPv4 = (s) => /^(?:\d{1,3}\.){3}\d{1,3}$/.test(String(s)) && String(s).split('.').every((o) => Number(o) <= 255);
function extractIPv4s(netXml, primary) {
  const out = [];
  const add = (ip) => {
    ip = String(ip || '').trim();
    if (isIPv4(ip) && !ip.startsWith('127.') && !ip.startsWith('169.254.') && ip !== '0.0.0.0' && !out.includes(ip)) out.push(ip);
  };
  // 일부 vCenter는 guest.net의 IP 원소를 <ipAddress xsi:type="xsd:string">처럼 속성을 붙여
  // 직렬화한다 → 속성을 허용하지 않으면 guest.net의 IP가 전부 누락되고 primary(=주로 사설)만
  // 남아, 'VM에 공인/추가 IP가 있어도 사설만 보이는' 문제가 생긴다. [^>]* 로 속성을 허용한다.
  // v2.695: NIC 의 <dnsConfig> 안 <ipAddress> 는 그 VM 이 **쓰는 DNS 서버** 주소다 — VM 에 설정된 IP 가 아니다.
  //   예전 정규식은 위치를 가리지 않아 8.8.8.8·사내 DNS 서버 주소가 VM IP 로 실려 IP 대장에 거짓 충돌·중복·멀티홈을 만들었다.
  //   DNS 블록을 먼저 지우고 읽는다(DNS 는 vmDns() 가 따로 읽는다).
  if (netXml) { for (const m of stripXmlBlocks(netXml, 'dnsConfig').matchAll(/<ipAddress[^>]*>([^<]+)<\/ipAddress>/g)) add(m[1]); }
  add(primary);
  return out;
}

/**
 * v2.695: `<tag …>…</tag>` 블록을 전부 지운다 — indexOf 로 선형(닫는 태그가 없는 입력에서 정규식 `[\s\S]*?` 는 시작마다 끝까지 훑는다).
 * 닫는 태그가 없으면 그 시작부터 끝까지 지운다(그 뒤 내용이 DNS 블록 안인지 밖인지 알 수 없으므로 IP 로 읽지 않는 쪽).
 */
export function stripXmlBlocks(xml, tag) {
  const s = String(xml || '');
  const open = `<${tag}`; const close = `</${tag}>`;
  let out = ''; let i = 0;
  for (;;) {
    let j = s.indexOf(open, i);
    // `<dnsConfigX` 같은 다른 태그는 건너뛴다(다음 글자가 공백·> 또는 / 여야 같은 태그).
    while (j >= 0 && !/[\s>/]/.test(s.charAt(j + open.length))) j = s.indexOf(open, j + 1);
    if (j < 0) { out += s.slice(i); break; }
    out += s.slice(i, j);
    const gt = s.indexOf('>', j);
    if (gt < 0) break;
    if (s.charAt(gt - 1) === '/') { i = gt + 1; continue; }   // <dnsConfig/>
    const k = s.indexOf(close, gt);
    if (k < 0) break;
    i = k + close.length;
  }
  return out;
}

/** `<tag …>…</tag>` 블록 내용 목록(선형). 같은 태그 중첩은 없는 필드에만 쓴다(dnsConfig·GuestStackInfo). */
function xmlBlocks(xml, tag, max = 64) {
  const s = String(xml || '');
  const open = `<${tag}`; const close = `</${tag}>`;
  const out = []; let i = 0;
  while (out.length < max) {
    let j = s.indexOf(open, i);
    while (j >= 0 && !/[\s>/]/.test(s.charAt(j + open.length))) j = s.indexOf(open, j + 1);
    if (j < 0) break;
    const gt = s.indexOf('>', j);
    if (gt < 0) break;
    if (s.charAt(gt - 1) === '/') { i = gt + 1; continue; }
    const k = s.indexOf(close, gt);
    if (k < 0) break;
    out.push(s.slice(gt + 1, k));
    i = k + close.length;
  }
  return out;
}

const DNS_LIST_MAX = 8;
const isIPv6 = (v) => /^[0-9a-f:.]+$/i.test(v) && v.includes(':') && v.length <= 45;
/** DNS 서버 주소로 받을 값 — IPv4(정규형) 또는 IPv6. 루프백(127.x — systemd-resolved 의 127.0.0.53 등)도 **설정값이므로 남긴다**. */
const dnsAddr = (v) => { v = String(v || '').trim(); return isIPv4(v) || isIPv6(v) ? v : null; };
const xmlText = (blk, tag) => {
  const v = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(blk)?.[1];
  return v == null ? null : v.trim().slice(0, 253);
};
const xmlBool = (blk, tag) => { const v = xmlText(blk, tag); return v === 'true' ? true : v === 'false' ? false : null; };

/** NetDnsConfigInfo 블록 하나 → { servers, domain, search, dhcp, hostName }. 아무것도 없으면 null. */
function parseDnsConfig(blk) {
  const servers = [];
  for (const m of blk.matchAll(/<ipAddress[^>]*>([^<]+)<\/ipAddress>/g)) {
    const a = dnsAddr(m[1]); if (a && !servers.includes(a) && servers.length < DNS_LIST_MAX) servers.push(a);
  }
  const search = [];
  for (const m of blk.matchAll(/<searchDomain[^>]*>([^<]+)<\/searchDomain>/g)) {
    const d = m[1].trim().slice(0, 253); if (d && !search.includes(d) && search.length < DNS_LIST_MAX) search.push(d);
  }
  const out = { servers, domain: xmlText(blk, 'domainName') || null, search, dhcp: xmlBool(blk, 'dhcp'), hostName: xmlText(blk, 'hostName') || null };
  return (servers.length || out.domain || search.length || out.dhcp != null || out.hostName) ? out : null;
}

/**
 * v2.695: VM 게스트가 보고한 DNS 설정 — `guest.net`(NIC 별 dnsConfig)과 `guest.ipStack`(OS 스택 dnsConfig).
 * 이미 매 주기 받는 두 속성에서 읽으므로 vCenter 왕복이 늘지 않는다.
 * @returns {null | { servers: string[], stack: object|null, nics: object[] }}
 *   servers = 스택 먼저, 그다음 NIC 순 합집합(최대 8). VMware Tools 가 아무것도 보고하지 않으면 **null(모름)** — 빈 배열('DNS 없음')과 구분한다.
 */
export function vmDns(netXml, ipStackXml) {
  let stack = null;
  for (const st of xmlBlocks(ipStackXml, 'GuestStackInfo', 8)) {
    for (const d of xmlBlocks(st, 'dnsConfig', 2)) { const c = parseDnsConfig(d); if (c) { stack = c; break; } }
    if (stack) break;
  }
  const nics = [];
  const nicBlocks = xmlBlocks(netXml, 'GuestNicInfo', 16);
  for (const nb of nicBlocks) {
    const d = xmlBlocks(nb, 'dnsConfig', 1)[0];
    const c = d ? parseDnsConfig(d) : null;
    if (!c) continue;
    nics.push({ network: xmlText(stripXmlBlocks(nb, 'dnsConfig'), 'network') || null, mac: xmlText(nb, 'macAddress') || null,
      servers: c.servers, domain: c.domain, search: c.search, dhcp: c.dhcp });
    if (nics.length >= 8) break;
  }
  // GuestNicInfo 경계를 못 찾는 직렬화 — dnsConfig 블록만이라도 읽는다(어느 NIC 인지는 모른다).
  if (!nicBlocks.length) {
    for (const d of xmlBlocks(netXml, 'dnsConfig', 8)) {
      const c = parseDnsConfig(d);
      if (c) nics.push({ network: null, mac: null, servers: c.servers, domain: c.domain, search: c.search, dhcp: c.dhcp });
    }
  }
  if (!stack && !nics.length) return null;
  const servers = [];
  for (const a of [...(stack?.servers || []), ...nics.flatMap((n) => n.servers)]) {
    if (!servers.includes(a) && servers.length < DNS_LIST_MAX) servers.push(a);
  }
  return { servers, stack, nics };
}
/** vmk 하나당 최대 이만큼만 싣는다(비정상 응답이 스냅샷을 키우지 않게). */
export const VMK_MAX = 32;
/**
 * v3.6.0(IP 관리 재설계 묶음 다): ESXi `config.network.vnic`(HostVirtualNic 배열) → [{ dev, ip, mask, pg }].
 * IPv4 정규형만 싣는다(IPv6 · DHCP 로 아직 주소가 없는 vmk 는 뺀다). `pg` 는 표준 스위치 포트그룹 이름 — 분산 스위치 vmk 는 이름이 없어 ''.
 * ipV6Config 블록을 먼저 지운다(그 안의 <ipAddress> 를 IPv4 자리로 읽지 않게). 순서는 vCenter 가 준 순서(보통 vmk0 이 먼저).
 */
export function parseVmks(xml) {
  const out = [];
  for (const blk of xmlBlocks(xml, 'HostVirtualNic', VMK_MAX)) {
    const v4 = stripXmlBlocks(blk, 'ipV6Config');
    const ip = String(xmlText(v4, 'ipAddress') || '').trim();
    if (!isIPv4(ip)) continue;
    const mask = String(xmlText(v4, 'subnetMask') || '').trim();
    out.push({ dev: String(xmlText(blk, 'device') || '').slice(0, 32), ip, mask: isIPv4(mask) ? mask : '', pg: String(xmlText(stripXmlBlocks(blk, 'spec'), 'portgroup') || '').slice(0, 128) });
  }
  return out;
}
/** v3.6.0: ESXi `config.network.dnsConfig`(HostDnsConfig) → { osHostName, osDomain }. 없으면 둘 다 null(못 읽음). */
export function hostDnsName(xml) {
  const s = String(xml || '');
  const h = String(xmlText(s, 'hostName') || '').trim();
  const d = String(xmlText(s, 'domainName') || '').trim();
  return { osHostName: h || null, osDomain: d || null };
}
export function vmIps(netXml, primary) {
  const ips = extractIPv4s(netXml, primary);
  return { ipAddress: ips[0] || (isIPv4(primary) ? String(primary) : null), ipAddresses: ips };
}

// guest.ipStack(GuestStackInfo[])에서 기본 게이트웨이(default route: network 0.0.0.0/prefix 0)를 추출.
function vmGateways(ipStackXml) {
  if (!ipStackXml) return [];
  const out = new Set();
  // 각 <ipRoute> 블록에서 network=0.0.0.0 & prefixLength=0 이면 <gateway><ipAddress>를 채택.
  // 89회차 F2: 블록 경계 · 게이트웨이 찾기는 선형(exactTagBodies · execAfter — 같은 결과).
  for (const blk of exactTagBodies(ipStackXml, '<ipRoute>', '</ipRoute>')) {
    const net = /<network>([^<]*)<\/network>/.exec(blk)?.[1] || '';
    const prefix = /<prefixLength>(\d+)<\/prefixLength>/.exec(blk)?.[1] || '';
    if ((net === '0.0.0.0' || net === '::') && (prefix === '0' || prefix === '')) {
      const gw = execAfter(blk, '<gateway>', /<ipAddress[^>]*>([^<]+)<\/ipAddress>/)?.[1];
      if (gw && isIPv4(gw)) out.add(gw);
    }
  }
  return [...out];
}

/**
 * v2.852: HostGraphicsInfo 한 블록의 `<vm type="VirtualMachine">vm-12</vm>` 목록 → { vms: ['vm-12', …] }.
 * vCenter 는 GPU 를 쓰는 VM 이 0 대면 vm 요소를 싣지 않는다 — 그래서 '0 대' 와 '필드를 모름' 을 블록만으로는 가를 수 없다.
 * graphicsInfo 를 받은 이상(이 함수가 불렸다) 이 수집기는 vm 을 읽는 판이므로 빈 목록 = 0 대로 둔다. 구버전 수집기·엣지의
 * 스냅샷에는 키 자체가 없어 소비처(gpu/allocTree.js)가 '배치 정보 없음' 으로 구분한다.
 * moref 형식(영숫자·-·_)만, 256개 상한(한 GPU 의 vGPU 수는 수십 대가 상한이다).
 */
export function graphicsVmRefs(blk) {
  const refs = [];
  for (const m of String(blk || '').matchAll(/<vm\b[^>]{0,200}>([^<]{1,64})<\/vm>/g)) {
    const r = m[1].trim();
    if (/^[\w.-]{1,64}$/.test(r) && !refs.includes(r)) refs.push(r);
    if (refs.length >= 256) break;
  }
  return { vms: refs };
}

// Parse host config.graphicsInfo (<HostGraphicsInfo> elements) into GPU list.
// v2.727(감사 E-12): 테스트가 memGB null 규칙을 고정할 수 있게 export(호출부는 그대로 모듈 내부).
export function parseGpus(xml) {
  if (!xml) return [];
  const out = [];
  for (const blk of xml.split(/<HostGraphicsInfo(?=[ >])/).slice(1)) {
    const deviceName = /<deviceName>([^<]*)<\/deviceName>/.exec(blk)?.[1] || '';
    const vendorName = /<vendorName>([^<]*)<\/vendorName>/.exec(blk)?.[1] || '';
    const gtype = /<graphicsType>([^<]*)<\/graphicsType>/.exec(blk)?.[1] || '';
    // v2.727(감사 E-12): memorySizeInKB 가 없으면 VRAM 을 **모르는 것**이다 — 0 GB 로 싣지 않는다(화면 '0 GB' = 거짓).
    //   보고된 0 은 그대로 0 이다. 소비처(gpu/hostGpu.js 는 이미 numOrNull 로 null 을 '용량 모름' 으로 본다).
    const memKB = numOrNull(/<memorySizeInKB>(\d+)<\/memorySizeInKB>/.exec(blk)?.[1]);
    const pciId = /<pciId>([^<]*)<\/pciId>/.exec(blk)?.[1] || '';
    // graphicsType: sharedDirect=vGPU(GRID), shared=vSGA 만 graphics로 '관리되는' GPU.
    // 그 외(basic/공란)는 vGPU로 단정하지 말 것 — 패스쓰루 GPU도 graphicsInfo에 빈
    // graphicsType으로 올라올 수 있어, 여기서 vGPU로 잡으면 패스쓰루가 0이 된다.
    // 비(非)shared GPU는 pciPassthruInfo(passthruEnabled) 검출에 맡긴다.
    const mode = /shareddirect/i.test(gtype) ? 'vgpu' : /shared/i.test(gtype) ? 'vsga' : null;
    if (mode && (deviceName || vendorName)) {
      out.push({
        model: deviceName || vendorName,
        vendor: vendorName,
        memGB: memKB == null ? null : Math.round(memKB / 1024 / 1024),
        mode,
        vgpuMode: mode === 'vgpu',
        pciId,
        // v2.852(GPU 할당 계층): 이 물리 GPU 를 쓰는 VM moref(HostGraphicsInfo.vm). 'GPU #n 에 어떤 VM' 의 근거다.
        //   이 판 수집기는 늘 싣는다(0 대면 []). 키가 없는 GPU(구버전 수집기·엣지 스냅샷)는 소비처가 '배치 정보 없음' 으로 센다.
        ...graphicsVmRefs(blk),
      });
    }
  }
  return out;
}

/**
 * Parse config.pciPassthruInfo + hardware.pciDevice for GPUs assigned in raw
 * PCI passthrough (DirectPath I/O). These do NOT appear in graphicsInfo. A GPU
 * is a PCI device with class id 0x03xx (VGA / 3D / display controller).
 * Returns [{ model, vendor, memGB:0, mode:'passthrough' }].
 *
 * `skipIds` excludes GPUs already presented via graphicsInfo (vGPU/vSGA). On
 * NVIDIA vGPU 호스트는 Shared Direct GPU가 graphicsInfo에도 나오고 동시에
 * pciPassthruInfo에 passthruEnabled=true로도 나오기 때문에, 같은 물리 GPU(동일
 * pciId)가 vGPU+패스쓰루로 이중 집계되는 문제를 막는다.
 */
function parsePassthruGpus(passthruXml, pciDeviceXml, skipIds) {
  if (!passthruXml || !pciDeviceXml) return [];
  const skip = skipIds || new Set();
  // Device ids that are passthrough-enabled (and active).
  const enabled = new Set();
  for (const blk of passthruXml.split(/<HostPciPassthruInfo(?=[ >])/).slice(1)) {
    const id = /<id>([^<]+)<\/id>/.exec(blk)?.[1];
    if (id && /<passthruEnabled>\s*true\s*<\/passthruEnabled>/i.test(blk)) enabled.add(id);
  }
  if (!enabled.size) return [];
  const out = [];
  for (const blk of pciDeviceXml.split(/<HostPciDevice(?=[ >])/).slice(1)) {
    const id = /<id>([^<]+)<\/id>/.exec(blk)?.[1];
    if (!id || !enabled.has(id) || skip.has(id)) continue; // graphicsInfo(vGPU/vSGA)와 중복 제거
    const classId = Number(/<classId>(-?\d+)<\/classId>/.exec(blk)?.[1] || 0);
    // PCI base class 0x03 = display controller (VGA 0x0300 / 3D 0x0302).
    if ((classId >> 8) !== 0x03) continue;
    const deviceName = /<deviceName>([^<]*)<\/deviceName>/.exec(blk)?.[1] || '';
    const vendorName = /<vendorName>([^<]*)<\/vendorName>/.exec(blk)?.[1] || '';
    const model = deviceName || vendorName || 'Passthrough GPU';
    // 패스쓰루 GPU는 PCI 정보에 VRAM이 없으므로 모델명에서 추론(없으면 0).
    // v2.852: pciId — VM 의 패스스루 장치(VirtualPCIPassthrough backing id)와 맞춰 'GPU #n 을 어느 VM 이 받았나' 를 가른다.
    out.push({ model, vendor: vendorName, memGB: inferGpuMemGB(model), mode: 'passthrough', vgpuMode: false, pciId: id });
  }
  return out;
}

/**
 * Parse config.storageDevice.hostBusAdapter (array) into [{ name,type,model,speedGbps,wwn,status }].
 * Array items are <HostHostBusAdapter xsi:type="HostFibreChannelHba|HostInternetScsiHba|...">.
 * FC link speed is reported in bits/sec; portWorldWideName is a decimal we render as hex.
 */
/**
 * summary.hardware.otherIdentifyingInfo에서 Dell 서비스태그를 추출한다.
 * 각 항목은 identifierValue + identifierType.key(예: ServiceTag/AssetTag)로 구성.
 * iDRAC의 SKU/SerialNumber와 동일하므로 전력(iDRAC)↔ESXi 호스트 자동 매핑 키가 된다.
 */
function parseServiceTag(xml) {
  if (!xml) return '';
  // 항목별로 분리(요소명은 환경에 따라 otherIdentifyingInfo/HostSystemIdentificationInfo).
  const blocks = xml.split(/<(?:otherIdentifyingInfo|HostSystemIdentificationInfo)(?=[ >])/).slice(1);
  const items = blocks.length ? blocks : [xml];
  let assetTag = '';
  for (const blk of items) {
    const val = /<identifierValue>([^<]*)<\/identifierValue>/.exec(blk)?.[1]?.trim() || '';
    if (!val) continue;
    const key = (/<key>([^<]*)<\/key>/.exec(blk)?.[1] || '').toLowerCase();
    if (key.includes('servicetag') || key.includes('serialnumbertag')) return val;
    if (key.includes('assettag') && !assetTag) assetTag = val;
  }
  return assetTag; // 서비스태그가 없으면 자산태그라도 매핑 보조키로 사용.
}

/**
 * config.network.pnic(물리 NIC) 파싱 — [{ device, mac, driver, model, vendor, speedMb, maxSpeedMb, link }].
 * linkSpeed는 링크가 살아있을 때만 있고, 다운 포트는 validLinkSpecification(지원속도)의 최대값으로
 * 정격을 판별한다(iDRAC NIC 속도 화면과 동일한 규칙). 모델명은 pnic의 <pci> 주소를
 * hardware.pciDevice의 <id>와 매칭해 deviceName/vendorName에서 얻는다(pnic 자체엔 모델이 없음).
 */
export function parsePnics(pnicXml, pciDeviceXml) {
  if (!pnicXml) return [];
  // PCI 주소 → { deviceName, vendorName } (NIC 모델명 도출용).
  const pciById = new Map();
  if (pciDeviceXml) {
    for (const blk of pciDeviceXml.split(/<HostPciDevice(?=[ >])/).slice(1)) {
      const id = /<id>([^<]+)<\/id>/.exec(blk)?.[1];
      if (!id) continue;
      pciById.set(id, {
        deviceName: xmlUnescape(/<deviceName>([^<]*)<\/deviceName>/.exec(blk)?.[1] || ''),
        vendorName: xmlUnescape(/<vendorName>([^<]*)<\/vendorName>/.exec(blk)?.[1] || ''),
      });
    }
  }
  const out = [];
  for (const blk of pnicXml.split(/<PhysicalNic(?=[ >])/).slice(1)) {
    const device = /<device>([^<]+)<\/device>/.exec(blk)?.[1] || '';
    if (!device) continue;
    const pci = /<pci>([^<]*)<\/pci>/.exec(blk)?.[1] || '';
    const driver = /<driver>([^<]*)<\/driver>/.exec(blk)?.[1] || '';
    const mac = /<mac>([^<]*)<\/mac>/.exec(blk)?.[1] || '';
    // 현재 링크 속도 — <linkSpeed><speedMb>N</speedMb>… (링크 다운이면 요소 자체가 없음).
    const cur = Number(/<linkSpeed[^>]*>\s*<speedMb>(\d+)<\/speedMb>/.exec(blk)?.[1] || 0);
    // 지원 속도(정격) — validLinkSpecification 반복 요소들의 speedMb 최대값.
    let maxMb = 0;
    for (const m of blk.matchAll(/<validLinkSpecification[^>]*>\s*<speedMb>(\d+)<\/speedMb>/g)) {
      const v = Number(m[1]); if (Number.isFinite(v) && v > maxMb) maxMb = v;
    }
    const pciInfo = pciById.get(pci);
    out.push({
      device, mac, driver, pci,
      model: pciInfo?.deviceName || '', vendor: pciInfo?.vendorName || '',
      speedMb: cur || 0, maxSpeedMb: Math.max(maxMb, cur) || 0, link: cur > 0,
    });
  }
  return out;
}

function parseHbas(xml) {
  if (!xml) return [];
  const out = [];
  const TYPE = {
    HostFibreChannelHba: 'FibreChannel', HostFibreChannelOverEthernetHba: 'FCoE',
    HostInternetScsiHba: 'iSCSI', HostBlockHba: 'Block',
    HostParallelScsiHba: 'SCSI', HostSerialAttachedHba: 'SAS', HostPcieHba: 'NVMe', HostRdmaDevice: 'RDMA',
  };
  // Split on each array element; tolerate both <HostHostBusAdapter and type-named tags.
  const blocks = xml.split(/<(?:HostHostBusAdapter|hostBusAdapter)(?=[ >])/).slice(1);
  for (const blk of blocks) {
    const xsi = /xsi:type="([^"]+)"/.exec(blk)?.[1] || '';
    const name = /<device>([^<]+)<\/device>/.exec(blk)?.[1] || /<key>[^<]*key-vim\.host\.[^.]*\.([^<]+)<\/key>/.exec(blk)?.[1] || '';
    const model = /<model>([^<]*)<\/model>/.exec(blk)?.[1] || '';
    const status = /<status>([^<]*)<\/status>/.exec(blk)?.[1] || '';
    const wwnDec = /<portWorldWideName>(\d+)<\/portWorldWideName>/.exec(blk)?.[1];
    const speedRaw = Number(/<speed>(\d+)<\/speed>/.exec(blk)?.[1] || 0); // FC: bits/sec
    let speedGbps = 0;
    if (speedRaw > 0) speedGbps = speedRaw >= 1e9 ? Math.round(speedRaw / 1e9) : (speedRaw <= 128 ? speedRaw : Math.round(speedRaw / 1000));
    let wwn = '';
    if (wwnDec) { try { wwn = BigInt(wwnDec).toString(16).padStart(16, '0').replace(/(..)(?=.)/g, '$1:'); } catch { /* ignore */ } }
    if (!name && !model) continue;
    out.push({ name, type: TYPE[xsi] || (xsi.replace(/^Host/, '').replace(/Hba$/, '') || 'HBA'), model, speedGbps, wwn, status });
  }
  return out;
}

/**
 * Parse runtime.healthSystemRuntime.systemHealthInfo.numericSensorInfo for
 * temperature sensors (sensorType=temperature). value = currentReading × 10^unitModifier.
 * Returns { tempC, tempMaxC, temps:[{name,c}] }. Prefers an ambient/inlet sensor
 * for tempC, else the max.
 */
export function parseTemps(xml) {
  if (!xml) return { tempC: null, tempMaxC: null, temps: [] };
  const temps = [];
  for (const blk of xml.split(/<HostNumericSensorInfo(?=[ >])/).slice(1)) {
    if (!/<sensorType>\s*temperature\s*<\/sensorType>/i.test(blk)) continue;
    const name = /<name>([^<]*)<\/name>/.exec(blk)?.[1] || '';
    const reading = Number(/<currentReading>(-?\d+)<\/currentReading>/.exec(blk)?.[1]);
    const mod = Number(/<unitModifier>(-?\d+)<\/unitModifier>/.exec(blk)?.[1] || 0);
    if (!Number.isFinite(reading)) continue;
    /*
     * v2.605(COL2605-05, 가능성): 판독 0 + healthState unknown 은 BMC 미준비·센서 미장착의 '못 읽음' 이다 —
     *   그대로 두면 흡기 0℃(급냉)로 채택·적재된다. 이 조합만 건너뛴다(정상 판독 0℃ 는 healthState 가 있다).
     */
    const hkey = execAfter(blk, '<healthState>', /<key>([^<]*)<\/key>/)?.[1] || '';   // 89회차 F2: 선형
    if (reading === 0 && /^unknown$/i.test(hkey.trim())) continue;
    const c = Math.round(reading * (10 ** mod) * 10) / 10;
    if (c > -50 && c < 200) temps.push({ name: name.trim(), c });
  }
  if (!temps.length) return { tempC: null, tempMaxC: null, temps: [] };
  const ambient = temps.find((t) => /ambient|inlet|intake|front/i.test(t.name));
  const max = temps.reduce((m, t) => (t.c > m.c ? t : m), temps[0]);
  return { tempC: (ambient || max).c, tempMaxC: max.c, temps: temps.slice(0, 12) };
}

/**
 * numericSensorInfo(하드웨어 상태)에서 호스트 소비전력(W)을 파싱. vSphere Client의
 * '하드웨어 상태'에 보이는 "System Board 1 Pwr Consumption" 같은 센서가 여기에 온다.
 * power.power.average 성능 카운터가 없는 환경에서도 IPMI 센서로 호스트 전력을 얻는다.
 * 반환: 와트(number) 또는 null(전력 센서 없음). value = currentReading × 10^unitModifier.
 */
export function parsePowerSensorWatts(xml) {
  if (!xml) return null;
  const sensors = [];
  for (const blk of xml.split(/<HostNumericSensorInfo(?=[ >])/).slice(1)) {
    const type = (/<sensorType>([^<]*)<\/sensorType>/i.exec(blk)?.[1] || '').trim().toLowerCase();
    const base = (/<baseUnits>([^<]*)<\/baseUnits>/i.exec(blk)?.[1] || '').trim().toLowerCase();
    const isWatt = /watt/.test(base);
    // v2.607(감사 COL2607-03): type 이 'power' 여도 단위가 와트가 아니면 건너뛴다. 예전에는 volt 만 뺐기 때문에
    //   'Power Supply N Input Current'(Amps) 같은 전류 센서가 와트로 읽혀 전류 센서만 있는 호스트가 '4W' 로 기록되고
    //   (vcPowerWatts 가 서므로 power.power.average 카운터 폴백까지 막혔다) 와트 입력 합에도 전류값이 섞였다.
    if (!isWatt) continue;                                 // 전력(W) 센서만 — 전압·전류·팬 등 제외
    if (/volt|amp/.test(base)) continue;                   // 'Volt-Amperes'·'Amps' 류 명시 제외
    const name = (/<name>([^<]*)<\/name>/.exec(blk)?.[1] || '').trim();
    const reading = Number(/<currentReading>(-?\d+)<\/currentReading>/.exec(blk)?.[1]);
    const mod = Number(/<unitModifier>(-?\d+)<\/unitModifier>/.exec(blk)?.[1] || 0);
    if (!Number.isFinite(reading)) continue;
    const w = Math.round(reading * (10 ** mod));
    if (w <= 0 || w > 100000) continue;                    // 비정상치 제외
    sensors.push({ name, w });
  }
  if (!sensors.length) return null;
  // 1) 전체 소비전력 센서(Pwr/Power Consumption · System Board Power) 우선 — 보통 1개.
  const consumption = sensors.filter((s) => /consumption|소비|총\s*전력/i.test(s.name) || /(system|sys)\b.*\b(pwr|power)/i.test(s.name));
  if (consumption.length) return consumption.reduce((a, s) => Math.max(a, s.w), 0);
  // 2) PSU 입력 전력 합(서버 총 소비에 근접).
  const inputs = sensors.filter((s) => /input/i.test(s.name));
  if (inputs.length) return inputs.reduce((a, s) => a + s.w, 0);
  // 3) 그 외: 단일 최대값.
  return sensors.reduce((a, s) => Math.max(a, s.w), 0);
}

/**
 * Classify a datastore's backing storage from its DatastoreInfo XML + summary.type.
 * Returns { storageType, remoteHost, ssd }.
 *   storageType: local | san | nas | vsan | vvol | other
 * VMFS volumes carry a HostVmfsVolume.local boolean that distinguishes a host's
 * internal disk (로컬) from a shared block LUN (SAN: FC/iSCSI/FCoE). NFS/CIFS are
 * NAS, and vSAN/vVol are their own categories.
 */
function parseDatastoreStorage(infoXml, summaryType) {
  const t = (summaryType || '').toUpperCase();
  if (t.startsWith('NFS') || t === 'CIFS') {
    const remoteHost = infoXml ? (/<remoteHost>([^<]*)<\/remoteHost>/.exec(infoXml)?.[1] || '') : '';
    return { storageType: 'nas', remoteHost, ssd: false };
  }
  if (t === 'VSAN') return { storageType: 'vsan', remoteHost: '', ssd: true };
  if (t === 'VVOL') return { storageType: 'vvol', remoteHost: '', ssd: false };
  if (t === 'PMEM') return { storageType: 'local', remoteHost: '', ssd: true };
  if (t === 'VMFS') {
    const local = infoXml ? /<local>\s*true\s*<\/local>/i.test(infoXml) : false;
    const ssd = infoXml ? /<ssd>\s*true\s*<\/ssd>/i.test(infoXml) : false;
    return { storageType: local ? 'local' : 'san', remoteHost: '', ssd };
  }
  return { storageType: 'other', remoteHost: '', ssd: false };
}

/**
 * Parse a VM's config.hardware.device for assigned GPUs (VirtualPCIPassthrough).
 *   - VmiopBackingInfo  → vGPU (mediated, has a <vgpu> profile)
 *   - Device/Dynamic/Plugin backing → raw PCI passthrough (DirectPath I/O)
 * Returns { type:'vgpu'|'passthrough'|'mixed', count, vgpu, passthrough, profile } or null.
 *
 * Count directly (don't split on '<device') because backing fields like
 * <deviceId> contain the substring "<device" and would break naive splitting,
 * which previously caused vGPU devices to be miscounted as raw passthrough.
 * `xsi:type="VirtualPCIPassthrough"` (with the closing quote) marks each device
 * and does NOT match the backing type `...VirtualPCIPassthroughVmiopBackingInfo`.
 */
export function parseVmGpu(deviceXml) {
  if (!deviceXml) return null;
  const total = (deviceXml.match(/xsi:type="VirtualPCIPassthrough"/g) || []).length;
  if (!total) return null;
  const vgpu = (deviceXml.match(/VmiopBackingInfo/g) || []).length;
  const passthrough = Math.max(0, total - vgpu);
  const type = vgpu && passthrough ? 'mixed' : (vgpu ? 'vgpu' : 'passthrough');
  const profile = /<vgpu>([^<]+)<\/vgpu>/.exec(deviceXml)?.[1] || '';
  const out = { type, count: total, vgpu, passthrough, profile };
  if (passthrough) out.pciIds = vmPassthroughPciIds(deviceXml);
  return out;
}

/**
 * v2.852(GPU 할당 계층): VM 의 패스스루 장치가 가리키는 호스트 PCI 주소 — 호스트 pciPassthruInfo 의 id 와 같은 꼴(0000:3b:00.0).
 * 장치(`xsi:type="VirtualPCIPassthrough"`)마다 그 장치의 첫 backing 안에서만 읽는다:
 *   DeviceBackingInfo `<id>`(정적 DirectPath) · DynamicBackingInfo `<assignedId>`(동적 DirectPath — 켜진 VM 에만 값이 있다).
 * vGPU(VmiopBackingInfo) 장치는 건너뛴다. 못 읽으면 그 장치만 빠진다(지어내지 않는다). 16개 상한.
 */
export const PCI_SEG_MAX = 65_536;
/**
 * 장치 조각의 첫 backing — `<backing\b[^>]{0,200}>…</backing>` 와 같은 뜻을 indexOf 로(v2.901 점검 E6 — 실측: 닫히지 않은 `<backing` 이 반복되면
 * 게으른 `[\s\S]*?` 가 시작점마다 끝까지 훑어 2차 시간이었다 · 250KB 1.6초). 조각은 PCI_SEG_MAX 로 먼저 자른다. 못 찾으면 null.
 */
function firstBacking(seg) {
  const CLOSE = '</backing>';
  let from = 0;
  for (let n = 0; n < 64; n++) {
    const i = seg.indexOf('<backing', from);
    if (i < 0) return null;
    from = i + 8;
    if (/\w/.test(seg[i + 8] || '')) continue;   // \b — <backingObjectId> 같은 다른 태그
    const gt = seg.indexOf('>', i + 8);
    if (gt < 0) return null;
    if (gt - (i + 8) > 200) continue;   // [^>]{0,200}
    const end = seg.indexOf(CLOSE, gt + 1);
    if (end < 0) return null;   // 뒤에도 닫힘이 없다 — 다음 <backing 도 맞을 수 없다
    return { head: seg.slice(i, Math.min(i + 200, end + CLOSE.length)), inner: seg.slice(gt + 1, end) };
  }
  return null;
}
export function vmPassthroughPciIds(deviceXml) {
  const ids = [];
  const parts = String(deviceXml || '').split(/xsi:type="VirtualPCIPassthrough"/).slice(1);
  for (const raw of parts) {
    const b = firstBacking(raw.length > PCI_SEG_MAX ? raw.slice(0, PCI_SEG_MAX) : raw);
    if (!b || /VmiopBackingInfo/.test(b.head)) continue;
    const id = /<assignedId>([^<]{1,64})<\/assignedId>/.exec(b.inner)?.[1] || /<id>([^<]{1,64})<\/id>/.exec(b.inner)?.[1] || '';
    const v = id.trim();
    if (/^[0-9a-fA-F:.]{5,32}$/.test(v) && !ids.includes(v)) ids.push(v);
    if (ids.length >= 16) break;
  }
  return ids;
}

// Snapshot count/size/createTime — soapParse.js의 순수 파서 snapshotInfo를 사용(워커 공유·단위테스트).

// vCenter PerformanceManager intervals and the counters we expose on demand.
/**
 * QueryPerf(다중 카운터) 응답 파싱 — 순수(v2.446). 반환 Map<counterId, [{t,v}]>.
 *
 * ⚠ v2.445 회귀의 원인: PerfEntityMetric 은 계열 컨테이너도 `<value xsi:type="PerfMetricIntSeries">`,
 * 그 안의 표본도 `<value>123</value>` 로 **같은 태그명**을 쓴다. `rv.split(/<value\b/)` 로 자르면
 * 안쪽 표본까지 split 경계가 되어 각 조각이 자기 여는 태그를 잃고, counterId 를 가진 조각에는
 * `<value>N</value>` 가 한 개도 안 남는다 → 전 카운터가 빈 배열 → 자원 축소 근거 리포트가
 * 모든 VM·모든 기간에서 '근거 불충분'. 그래서 계열 경계는 **`<id>` 블록**으로 잡는다
 * (표본에는 `<id>` 가 없으므로 안전). 회귀 테스트: server/test/perfParse.test.js.
 *
 * 같은 counterId 가 여러 번 오면(인스턴스별 계열) **집계(빈 instance)를 우선**하고, 집계가 없으면
 * 첫 계열만 쓴다 — 인스턴스 계열이 집계를 덮어써 vCPU 한 개 값만 남는 것을 막는다.
 */
export function parsePerfMultiXml(xml, counterIds = []) {
  const ids = [...new Set((counterIds || []).filter(Boolean).map(String))];
  const out = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rv = returnvalBodies(xml || '', { max: 1 })[0] || '';   // 75회차: 선형(soapParse.js — 게으른 정규식은 닫히지 않은 태그 반복에 O(n²))
  if (!rv) return out;
  // sampleInfo 는 계열이 아니라 엔티티 단위로 한 번(공통 타임스탬프).
  const times = [...rv.matchAll(/<timestamp>([^<]+)<\/timestamp>/g)].map((m) => m[1]);
  const marks = perfIdMarks(rv);
  const picked = new Map(); // cid -> 채택한 instance
  for (let i = 0; i < marks.length; i++) {
    const cid = /<counterId>(\d+)<\/counterId>/.exec(marks[i].inner)?.[1];
    if (!cid || !out.has(cid)) continue;
    const instance = /<instance>([^<]*)<\/instance>/.exec(marks[i].inner)?.[1] || '';
    // 이미 담았으면 건너뛴다 — 단 '인스턴스 계열 → 집계 계열' 로의 승격만 허용.
    if (picked.has(cid) && !(picked.get(cid) !== '' && instance === '')) continue;
    const from = marks[i].end;
    const to = i + 1 < marks.length ? marks[i + 1].start : rv.length;
    const vals = [...rv.slice(from, to).matchAll(/<value>(-?\d+)<\/value>/g)].map((m) => Number(m[1]));
    if (!vals.length) continue;
    const n = Math.min(times.length, vals.length);
    const pts = [];
    for (let k = 0; k < n; k++) pts.push({ t: times[k], v: vals[k] });
    out.set(cid, pts);
    picked.set(cid, instance);
  }
  return out;
}

export const PERF_INTERVALS = { realtime: 20, day: 300, week: 1800, month: 7200, year: 86400 };

/**
 * 파생 알람의 '발생 시각'(v2.598 VC2598-05). 이 수집기가 만드는 알람(호스트 끊김·고사용률·DS 사용률)은
 * vCenter 이벤트가 아니라 **매 수집마다 다시 계산**하므로, 예전에는 time 이 매 수집 시각이라 사흘째 끊긴
 * 호스트도 '방금 발생' 으로 보였다. 알람 id → 처음 관측한 시각을 들고 있다가 그 값을 time 으로 쓴다.
 * 이번 수집에 없는 id 는 지운다(해소 → 다시 생기면 새 발생). ⚠ 인메모리라 **프로세스 재시작 시 초기화**된다 —
 * 그래서 `timeBasis:'first-seen'` 과 `lastSeen` 을 함께 실어 화면이 '포탈이 처음 본 시각' 임을 밝힐 수 있게 한다.
 * 크기는 현재 알람 수로 묶인다(vCenter 별로 정리).
 */
const _alarmFirstSeen = new Map(); // vcId -> Map<alarmId, epochMs>
export function stampAlarmFirstSeen(vcId, alarms, now, store = _alarmFirstSeen) {
  const prev = store.get(vcId) || new Map();
  const next = new Map();
  const lastSeen = new Date(now).toISOString();
  for (const a of alarms || []) {
    const first = prev.get(a.id) ?? next.get(a.id) ?? now;
    next.set(a.id, first);
    a.time = new Date(first).toISOString();
    a.lastSeen = lastSeen;
    a.timeBasis = 'first-seen';
  }
  if (next.size) store.set(vcId, next); else store.delete(vcId);
  return alarms;
}
/**
 * 수집 작업자가 돌려준 스냅샷의 파생 알람에 **이 포탈의** 발생 시각을 다시 찍는다(수집 작업자 1단계 점검 P-D3). 발생 시각 기억은 수집한 프로세스의 메모리에
 * 있어, 작업자로 넘기거나 작업자가 다시 뜰 때마다 사흘째 끊긴 호스트가 '방금 발생' 으로 돌아갔다. 포탈이 같은 기억(위 맵)을 이어 간다 —
 * 포탈이 직접 수집하다 넘겨도 · 작업자가 다시 떠도 · 다시 직접 수집으로 돌아와도 같은 시각이다. 파생 알람(timeBasis 'first-seen')만 건드린다.
 */
export function restampWorkerAlarms(vcId, alarms, now = Date.now()) {
  const derived = (Array.isArray(alarms) ? alarms : []).filter((a) => a && typeof a === 'object' && a.timeBasis === 'first-seen' && a.id != null);
  const prev = _alarmFirstSeen.get(vcId) || new Map();
  const next = new Map();
  for (const a of derived) {
    const mine = prev.get(a.id) ?? next.get(a.id);
    const theirs = Date.parse(a.time);
    // 포탈이 기억하는 시각이 있으면 그것(더 이르다 — 작업자는 방금 떴을 수 있다). 없으면 작업자가 본 시각(미래로는 가지 않게).
    const first = mine ?? (Number.isFinite(theirs) ? Math.min(theirs, now) : now);
    next.set(a.id, first);
    a.time = new Date(first).toISOString();
  }
  if (next.size) _alarmFirstSeen.set(vcId, next); else _alarmFirstSeen.delete(vcId);
  return alarms;
}

/**
 * QueryPerf 표본 → 차트 점(v2.598 VC2598-02). vCenter 는 그 시각의 값을 모르면 **-1** 을 준다(수집 공백·
 * 호스트 재부팅·VM 꺼짐 구간). 예전에는 `Math.max(0, v)` 로 **0 으로 그려** '부하 없음' 이라는 거짓이 됐다 —
 * 결측은 `null` 로 두어 차트가 선을 끊고, 평균·스파크라인 소비처는 이미 null 을 걸러 쓴다.
 */
export function entityMetricPoints(raw, div = 1) {
  return (raw || []).map((p) => {
    const v = Number(p?.v);
    if (!Number.isFinite(v) || v < 0) return { t: p?.t, v: null };
    return { t: p.t, v: div > 1 ? Math.round((v / div) * 10) / 10 : v };
  });
}
const PERF_COUNTERS = {
  cpu: { key: 'cpu.usage.average', unit: '%', div: 100 },
  mem: { key: 'mem.usage.average', unit: '%', div: 100 },
  disk: { key: 'disk.usage.average', unit: 'KBps', div: 1 },
  net: { key: 'net.usage.average', unit: 'KBps', div: 1 },
};

/**
 * On-demand performance query for a single entity (VM or Host) — not part of
 * the regular poll. type: cpu|mem|disk|net, interval: realtime|day|week|month|year.
 * Returns { type, interval, unit, points:[{t,v}] }. Throws on failure.
 */
export async function fetchEntityMetric(vc, entityType, moref, type, interval, { start, end } = {}) {
  const cfg = PERF_COUNTERS[type];
  if (!cfg) throw new Error(`지원하지 않는 지표: ${type}`);
  const intervalId = PERF_INTERVALS[interval] || 20;
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const counterId = map.get(cfg.key);
    if (!counterId) throw new Error(`vCenter에 카운터가 없습니다: ${cfg.key}`);
    // A specified date range uses startTime/endTime; otherwise the rolling window.
    const startTime = start ? new Date(start).toISOString() : null;
    const endTime = end ? new Date(end).toISOString() : null;
    const maxSample = (!startTime && interval === 'realtime') ? 180 : 0;
    const raw = await c.queryEntityPerf(entityType, moref, counterId, intervalId, maxSample, { startTime, endTime });
    const points = entityMetricPoints(raw, cfg.div);
    return { ok: true, type, interval, unit: cfg.unit, points, start: startTime, end: endTime };
  } finally {
    await c.logout();
  }
}

export const fetchVmMetric = (vc, moref, type, interval, opts) => fetchEntityMetric(vc, 'VirtualMachine', moref, type, interval, opts);
export const fetchHostMetric = (vc, moref, type, interval, opts) => fetchEntityMetric(vc, 'HostSystem', moref, type, interval, opts);

/**
 * v2.911 — `historicalInterval` 응답(PerfInterval 블록들)을 { day, week, month, year }(보관 초) 로. 켜진(enabled) 주기만 · samplingPeriod 로 이름을 찾는다.
 * 하나도 못 읽으면 null(호출자가 기본값을 쓴다 — 지어내지 않는다).
 */
export function parseHistoricalIntervals(xml) {
  const byPeriod = { 300: 'day', 1800: 'week', 7200: 'month', 86400: 'year' };
  const out = {};
  for (const blk of String(xml || '').split('<PerfInterval').slice(1)) {
    const period = Number(/<samplingPeriod>(\d+)<\/samplingPeriod>/.exec(blk)?.[1]);
    const length = Number(/<length>(\d+)<\/length>/.exec(blk)?.[1]);
    const enabled = /<enabled>(true|false)<\/enabled>/.exec(blk)?.[1];
    const name = byPeriod[period];
    if (!name || !Number.isFinite(length) || length <= 0 || enabled === 'false') continue;
    out[name] = length;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * v2.911 — 창(start~end)의 **나이**로 롤업을 고른다(순수). vCenter 는 보관 주기 밖 구간을 그 롤업으로 물으면 빈 응답을 주므로,
 * 요청한 롤업이 창의 시작을 보관하지 못하면 더 거친 롤업으로 올린다(요청보다 가늘게는 가지 않는다). 실시간은 창이 없다(최근 1시간만).
 * @returns {{ name: string, id: number }} name = realtime|day|week|month|year · id = 초
 */
export function pickPerfInterval({ interval, start = null, end = null, now = Date.now(), retention = PERF_RETENTION_DEFAULT } = {}) {
  const order = ['day', 'week', 'month', 'year'];
  const req = PERF_INTERVALS[interval] ? interval : 'realtime';
  if (req === 'realtime' || (!start && !end)) return { name: req, id: PERF_INTERVALS[req] };
  const startMs = start ? Date.parse(start) : null;
  const ageSec = Number.isFinite(startMs) ? Math.max(0, (now - startMs) / 1000) : 0;
  const from = Math.max(0, order.indexOf(req));
  for (let i = from; i < order.length; i++) {
    const keep = Number(retention?.[order[i]]);
    if (Number.isFinite(keep) && keep > 0 && ageSec <= keep) return { name: order[i], id: PERF_INTERVALS[order[i]] };
  }
  return { name: 'year', id: PERF_INTERVALS.year };
}

/**
 * v2.911 — 지표 여러 개(cpu·mem·disk·net)를 **로그인 1회 · QueryPerf 1회**로 받는다(성능 화면 · 드로어 스파크). 예전 `fetchEntityMetric` 은
 * 지표마다 login→QueryPerf→logout 이라 4지표면 로그인 4회였다(v2.591 계정 잠금 규칙의 경계). 과거 창은 `pickPerfInterval` 로 롤업을 고르고
 * 실제 쓴 값을 `interval` 로 돌려준다. 카운터가 없는 지표는 던지지 않고 그 계열만 `error` 로(나머지는 그린다).
 */
export async function fetchEntityMetrics(vc, entityType, moref, types, interval, { start, end, now = Date.now() } = {}) {
  const list = [...new Set((types || []).filter((t) => PERF_COUNTERS[t]))];
  if (!list.length) throw new Error('지표가 없습니다(cpu·mem·disk·net).');
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const { retention, source: retentionSource } = await c.perfRetention();
    const startTime = start ? new Date(start).toISOString() : null;
    const endTime = end ? new Date(end).toISOString() : null;
    const picked = pickPerfInterval({ interval, start: startTime, end: endTime, now, retention });
    const maxSample = (!startTime && picked.name === 'realtime') ? 180 : 0;
    const ids = []; const missing = [];
    for (const t of list) { const id = map.get(PERF_COUNTERS[t].key); if (id) ids.push(id); else missing.push(t); }
    const raw = ids.length ? await c.queryEntityPerfMulti(entityType, moref, ids, picked.id, { startTime, endTime, maxSample }) : new Map();
    const series = {};
    for (const t of list) {
      const cfg = PERF_COUNTERS[t];
      const id = map.get(cfg.key);
      series[t] = id ? { unit: cfg.unit, points: entityMetricPoints(raw.get(id) || [], cfg.div) }
        : { unit: cfg.unit, points: null, error: `vCenter에 카운터가 없습니다: ${cfg.key}` };
    }
    return {
      ok: true, types: list, requested: PERF_INTERVALS[interval] ? interval : 'realtime', interval: picked.name, sampleSec: picked.id,
      start: startTime, end: endTime, past: !!(startTime || endTime), refreshSec: 20, retention, retentionSource, series, missingCounters: missing,
    };
  } finally {
    await c.logout();
  }
}
export const fetchVmMetrics = (vc, moref, types, interval, opts) => fetchEntityMetrics(vc, 'VirtualMachine', moref, types, interval, opts);

/**
 * v2.925(B-③) — 호스트 물리 NIC(vmnic)별 드롭·에러·패킷·KBps, **실시간 최근 1시간**(로그인 1회 · QueryPerf 1회).
 *   카탈로그에 없는 카운터는 던지지 않고 missingCounters 로(나머지는 보여 준다). 요약 규약은 nicPerf.js summarizeNicPerf.
 *   주기 수집이 아니다 — 화면 버튼으로만 부른다(고RTT vCenter 에 로그인을 늘리지 않게).
 */
export async function fetchHostNicStats(vc, moref) {
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const idOf = {}; const missing = [];
    for (const [k, key] of Object.entries(HOST_NIC_COUNTERS)) { const id = map.get(key); if (id) idOf[k] = String(id); else missing.push(k); }
    const parsed = Object.keys(idOf).length
      ? await c.queryEntityPerfInstances('HostSystem', moref, Object.values(idOf), PERF_INTERVALS.realtime, { maxSample: NIC_REALTIME_SAMPLES })
      : parsePerfInstancesXml('', []);
    const sum = summarizeNicPerf(parsed, idOf);
    return { ok: true, interval: 'realtime', sampleSec: PERF_INTERVALS.realtime, ...sum, missingCounters: missing, instancesTruncated: !!parsed.truncated };
  } finally {
    await c.logout();
  }
}
export const fetchHostMetrics = (vc, moref, types, interval, opts) => fetchEntityMetrics(vc, 'HostSystem', moref, types, interval, opts);

/**
 * 자원 축소 근거 리포트용 VM 카운터(v2.445). ⚠ v2.582 정정 — 예전 주석은 "전부 통계 레벨 1" 이라 적었지만
 * 같은 파일의 실시간 폴백 주석(v2.481)이 밝히듯 **mem.active·mem.swapped 는 레벨 2** 다(기본 레벨 1 의 vCenter
 * 에서는 주/월/년 롤업이 비어 온다). 어느 카운터가 어느 레벨인지는 하드코딩하지 않는다 — vCenter 카탈로그의
 * <level> 을 `perfCounterLevels()` 로 읽어 `levels` 로 돌려준다(그 vCenter 가 답한 값).
 *  - cpu.usagemhz.average  : 실제 사용 MHz(vCPU 산정 근거)      - cpu.usage.average : 사용률 %(×0.01)
 *  - cpu.ready.summation   : Ready 시간 ms(경합 — 감축 보류 신호. %Ready = ms/(interval*1000)/vCPU)
 *  - mem.active.average    : 게스트가 실제로 만지는 메모리 KB(VMware 가이드의 '워킹셋' 추정 지표)
 *  - mem.consumed.average  : 호스트가 그 VM 에 실제 배정한 KB(캐시 포함 — 감축 시 최소 여유 기준)
 *  - mem.vmmemctl.average  : 벌룬 KB(>0 = 호스트 메모리 압박으로 회수 중 → 감축 금지 신호)
 *  - mem.swapped.average   : 호스트 스왑 KB(>0 = 심각한 압박 → 감축 금지)
 *  - mem.usage.average     : 사용률 %(×0.01)
 * 카운터 이름·의미는 VMware 'Performance Best Practices for vSphere' 및 'Memory Resource Management' 문서 기준.
 */
export const RIGHTSIZE_COUNTERS = {
  cpuUsageMhz:   { key: 'cpu.usagemhz.average', unit: 'MHz', div: 1 },
  cpuUsagePct:   { key: 'cpu.usage.average',    unit: '%',   div: 100 },
  cpuReadyMs:    { key: 'cpu.ready.summation',  unit: 'ms',  div: 1 },
  memActiveMB:   { key: 'mem.active.average',   unit: 'MB',  div: 1024 },
  memConsumedMB: { key: 'mem.consumed.average', unit: 'MB',  div: 1024 },
  memBalloonMB:  { key: 'mem.vmmemctl.average', unit: 'MB',  div: 1024 },
  memSwappedMB:  { key: 'mem.swapped.average',  unit: 'MB',  div: 1024 },
  memUsagePct:   { key: 'mem.usage.average',    unit: '%',   div: 100 },
};

/**
 * 한 VM 의 리포트 계열 전부를 **로그인 1회 + QueryPerf 1회** 로 가져온다.
 * interval: day|week|month|year(PERF_INTERVALS).
 * 반환 { intervalSec, series:{name:[{t,v}]}, missing:[], empty:[], noData:[] } — 계열이 빈 이유를
 * **세 가지로 구분**한다(v2.449). 셋 다 화면에는 '—' 로 보이지만 원인과 대응이 완전히 다르다:
 *   · missing — vCenter **카운터 카탈로그에 그 카운터가 없다**(버전 차이). 조회 자체가 불가.
 *   · empty   — 카탈로그에는 있는데 **QueryPerf 가 그 계열을 아예 안 돌려줬다**. 그 롤업 구간의
 *               통계 레벨이 이 카운터를 수집하지 않는 경우가 대표적이다.
 *   · noData  — 표본은 왔는데 **전부 결측(-1)**. 카운터는 수집 대상이지만 이 기간 값이 없다
 *               (VM 이 꺼져 있었거나 보관 기간이 지났음).
 * 구분이 없으면 사용자가 '통계 레벨을 올려야 하는지 / 기간을 줄여야 하는지' 를 판단할 수 없다
 * (v2.445~2.448 에서 mem.active·mem.swapped 가 조용히 '—' 로만 나오던 문제).
 */
export async function fetchVmRightsizeSeries(vc, moref, interval, { start, end } = {}) {
  const intervalId = PERF_INTERVALS[interval] || 1800;
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const wanted = rightsizeWanted(map);
    // v2.582 ARCH-5: 계열별 통계 레벨(그 vCenter 카탈로그 값). empty 인 계열의 레벨이 1 보다 크면 화면이
    // '이 카운터는 레벨 N 이 필요합니다' 라고 **그 vCenter 가 답한 값으로** 말한다(추측 아님).
    const lvMap = await c.perfCounterLevels();
    const levels = Object.fromEntries(wanted.map((w) => [w.name, lvMap.get(w.cfg.key) ?? null]));
    // 진단 문구에는 vCenter 카운터 키를 함께 싣는다 — 사용자가 vCenter 에서 바로 대조할 수 있게(rsLabel).
    const missing = wanted.filter((w) => !w.id).map(rsLabel);
    const empty = [];
    const noData = [];
    const startTime = start ? new Date(start).toISOString() : null;
    const endTime = end ? new Date(end).toISOString() : null;
    const raw = await c.queryEntityPerfMulti('VirtualMachine', moref, wanted.map((w) => w.id), intervalId, { startTime, endTime });
    const series = mapRightsizeRaw(wanted, raw, empty, noData);
    // 실시간(20초) 현재값 폴백 — mem.active 같은 level-2 카운터는 기본 통계 레벨(1)에서 주/월/년
    // 롤업에 안 잡히지만(그래서 empty/noData), vCenter 는 **실시간 구간(최근 ~1시간)** 에서는 늘
    // 수집한다. 그 현재값을 별도로 조회해 '이력엔 없어도 현재값은 이렇다'를 정직하게 채운다.
    // 주의: 이 값은 **다일 감축 하한 계산엔 쓰지 않는다**(1시간 표본이라 다일 피크를 과소추정) —
    // 화면에 '실시간(최근 1시간)' 으로 명시해 참고값으로만 보인다.
    const rtNeed = rtFallbackNeeded(wanted, empty, noData);
    let realtime = null;
    if (rtNeed.length && interval !== 'realtime') {
      try {
        const rtStart = new Date(Date.now() - 3_600_000).toISOString();
        const rtEnd = new Date().toISOString();
        const rtRaw = await c.queryEntityPerfMulti('VirtualMachine', moref, rtNeed.map((w) => w.id), PERF_INTERVALS.realtime, { startTime: rtStart, endTime: rtEnd });
        realtime = summarizeRealtime(rtNeed, rtRaw);
      } catch { realtime = null; /* 실시간도 안 되면 조용히 넘어간다 — 이력 '표본 없음' 안내는 유지 */ }
    }
    return { intervalSec: intervalId, series, missing, empty, noData, realtime, levels };
  } finally {
    await c.logout();
  }
}

/* ── 리포트 계열 공용 헬퍼(v2.497: 단건 fetchVmRightsizeSeries 와 배치 fetchVmsRightsizeBatch 가 공유) ── */
const rsLabel = (w) => `${w.name}(${w.cfg.key})`;
/** 카운터 카탈로그 → wanted 목록(id 없으면 null = missing). */
function rightsizeWanted(map) {
  return Object.entries(RIGHTSIZE_COUNTERS).map(([name, cfg]) => ({ name, cfg, id: map.get(cfg.key) || null }));
}
/** raw(Map counterId → [{t,v}]) → series. empty/noData 배열에 사유를 push 한다(-1 결측 → null, 단위 나눔). */
function mapRightsizeRaw(wanted, raw, empty, noData) {
  const series = {};
  for (const w of wanted) {
    if (!w.id) { series[w.name] = []; continue; }
    const pts = (raw && raw.get(w.id)) || [];
    if (!pts.length) { series[w.name] = []; empty.push(rsLabel(w)); continue; }
    // vCenter 는 결측을 -1 로 준다 → null 로 바꿔 차트가 0 으로 오해하지 않게 한다.
    const mapped = pts.map((p) => ({ t: p.t, v: p.v < 0 ? null : (w.cfg.div > 1 ? Math.round((p.v / w.cfg.div) * 10) / 10 : p.v) }));
    series[w.name] = mapped;
    if (mapped.every((p) => p.v == null)) noData.push(rsLabel(w));
  }
  return series;
}
const RT_FALLBACK = new Set(['memActiveMB', 'memConsumedMB', 'memBalloonMB', 'memSwappedMB']);
/** 이력이 빈 메모리 계열 중 실시간(20초) 구간에서 다시 볼 것들. */
function rtFallbackNeeded(wanted, empty, noData) {
  const emptySet = new Set([...empty, ...noData]);
  return wanted.filter((w) => w.id && RT_FALLBACK.has(w.name) && emptySet.has(rsLabel(w)));
}
/** 실시간 raw → { name: {latest,max,avg,samples} } 또는 null. */
function summarizeRealtime(rtNeed, rtRaw) {
  const rt = {};
  for (const w of rtNeed) {
    const vals = ((rtRaw && rtRaw.get(w.id)) || [])
      .map((p) => (p.v < 0 ? null : (w.cfg.div > 1 ? Math.round((p.v / w.cfg.div) * 10) / 10 : p.v)))
      .filter((v) => v != null);
    if (!vals.length) continue;
    const sum = vals.reduce((s, x) => s + x, 0);
    rt[w.name] = { latest: vals[vals.length - 1], max: Math.max(...vals), avg: Math.round((sum / vals.length) * 10) / 10, samples: vals.length };
  }
  return Object.keys(rt).length ? rt : null;
}

/**
 * 여러 VM 의 리포트 계열 8종을 **로그인 1회 + 청크당 QueryPerf 1회** 로 가져온다(v2.497, 엑셀 내보내기용).
 * 단건 fetchVmRightsizeSeries 를 VM 수만큼 돌리면 왕복이 VM 수 × 3 이라 고RTT 회선에서 수십 VM 이
 * 분 단위가 된다. 반환 Map&lt;moref, { intervalSec, series, missing, empty, noData, realtime }&gt; —
 * 각 값은 단건 반환과 같은 형태라 analyzeRightsize 에 그대로 넣는다.
 *
 * chunkSize 기본 8: 계열 8개 × 표본(30일 'month' 360 / 1년 'year' 365) ≈ 요청당 2~3만 값 — 기존 사용률
 * 배치(2계열 × 25 VM)와 비슷한 응답 크기·정규식 파싱 CPU. 청크 사이 setImmediate 로 양보한다.
 * 실시간 폴백은 이력이 빈 VM 만 모아 청크 25 로 별도 배치한다(VM 마다 한 번 더 왕복하지 않게).
 */
export async function fetchVmsRightsizeBatch(vc, morefs, interval, { start, end, chunkSize = 8 } = {}) {
  const intervalId = PERF_INTERVALS[interval] || 1800;
  const refs = [...new Set((morefs || []).filter(Boolean).map(String))];
  const out = new Map();
  if (!refs.length) return out;
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const wanted = rightsizeWanted(map);
    const missing = wanted.filter((w) => !w.id).map(rsLabel);
    const ids = wanted.map((w) => w.id).filter(Boolean);
    const startTime = start ? new Date(start).toISOString() : null;
    const endTime = end ? new Date(end).toISOString() : null;
    const size = Math.max(1, Math.min(50, Number(chunkSize) || 8));
    const rtNeedByRef = new Map();
    for (let i = 0; i < refs.length; i += size) {
      const chunk = refs.slice(i, i + size);
      const byRef = ids.length ? await c.queryEntitiesPerfBatch('VirtualMachine', ids, chunk, intervalId, { startTime, endTime }) : new Map();
      for (const ref of chunk) {
        const empty = []; const noData = [];
        const series = mapRightsizeRaw(wanted, byRef.get(ref), empty, noData);
        out.set(ref, { intervalSec: intervalId, series, missing: [...missing], empty, noData, realtime: null });
        const need = rtFallbackNeeded(wanted, empty, noData);
        if (need.length && interval !== 'realtime') rtNeedByRef.set(ref, need);
      }
      if (i + size < refs.length) await yieldTurn();
    }
    // 실시간 폴백 배치 — 필요한 VM 만, 필요한 카운터의 합집합으로 조회(VM 별로는 자기 필요분만 요약).
    if (rtNeedByRef.size) {
      const rtIds = [...new Set([...rtNeedByRef.values()].flat().map((w) => w.id))];
      const rtRefs = [...rtNeedByRef.keys()];
      const rtStart = new Date(Date.now() - 3_600_000).toISOString();
      const rtEnd = new Date().toISOString();
      for (let i = 0; i < rtRefs.length; i += 25) {
        const chunk = rtRefs.slice(i, i + 25);
        try {
          const rtByRef = await c.queryEntitiesPerfBatch('VirtualMachine', rtIds, chunk, PERF_INTERVALS.realtime, { startTime: rtStart, endTime: rtEnd });
          for (const ref of chunk) { const e = out.get(ref); if (e) e.realtime = summarizeRealtime(rtNeedByRef.get(ref), rtByRef.get(ref)); }
        } catch { /* 실시간 폴백 실패는 조용히 — 이력 '표본 없음' 안내는 유지(단건과 같은 규약) */ }
        if (i + 25 < rtRefs.length) await yieldTurn();
      }
    }
    return out;
  } finally {
    await c.logout();
  }
}

/**
 * 여러 VM 의 기간 CPU·메모리 사용률 요약(v2.492) — 로그인 1회 + 청크당 QueryPerf 1회.
 *
 * 반환 Map&lt;moref, {cpuPct,cpuMax,memPct,memMax,samples,coverageDays} | null&gt;.
 * null = 그 VM 표본 없음(꺼져 있었음·보관 기간 밖·통계 레벨 문제) — 0 으로 채우지 않는다.
 * counters: cpu.usage.average · mem.usage.average(둘 다 vCenter 통계 레벨 1 계열).
 *
 * chunkSize: 한 QueryPerf 에 넣을 VM 수(기본 25). 응답 XML 크기가 (VM 수 × 표본 수)에 정비례하고
 * 파싱이 메인스레드 정규식이라, 청크를 키우면 이벤트 루프 정지 위험이 커진다.
 * 반환에 실패 사유를 싣지 않는 대신, 카운터 자체가 없으면 counters:[] 로 알린다.
 */
export async function fetchVmsUsageBatch(vc, morefs, interval, { start, end, chunkSize = 25 } = {}) {
  const intervalId = PERF_INTERVALS[interval] || PERF_INTERVALS.month;
  const refs = [...new Set((morefs || []).filter(Boolean).map(String))];
  const out = new Map();
  if (!refs.length) return { usage: out, counters: [], intervalSec: intervalId };
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const cpuId = map.get('cpu.usage.average') || null;
    const memId = map.get('mem.usage.average') || null;
    const ids = [cpuId, memId].filter(Boolean);
    if (!ids.length) return { usage: out, counters: [], intervalSec: intervalId };
    const startTime = start ? new Date(start).toISOString() : null;
    const endTime = end ? new Date(end).toISOString() : null;
    const size = Math.max(1, Math.min(100, Number(chunkSize) || 25));
    for (let i = 0; i < refs.length; i += size) {
      const chunk = refs.slice(i, i + size);
      const byRef = await c.queryVmsPerfBatch(ids, chunk, intervalId, { startTime, endTime });
      for (const ref of chunk) out.set(ref, summarizeVmUsage(byRef.get(ref), { cpuId, memId }));
      // 청크 사이에 이벤트 루프를 양보한다 — 대량 export 패턴(routes/api gpuSeriesExport)과 같은 이유.
      if (i + size < refs.length) await yieldTurn();
    }
    return { usage: out, counters: [cpuId ? 'cpu.usage.average' : null, memId ? 'mem.usage.average' : null].filter(Boolean), intervalSec: intervalId };
  } finally {
    await c.logout();
  }
}

/**
 * 호스트 여러 대의 CPU·메모리 사용률 **시계열**(v2.494) — 로그인 1회 + 청크당 QueryPerf 1회.
 *
 * 왜 필요한가: '추이' 화면을 호스트·클러스터 단위로 보려면 per-호스트 시계열이 필요한데 우리 DB 에는
 * vCenter 단위 합계만 있다(`metrics/sampler.js` 가 per-호스트 계열을 만들지 않는다 — 의도된 설계).
 * 그래서 vCenter 성능 롤업에서 요청 시에만 빌려온다. 클러스터는 호출자가 호스트별 계열을 평균한다
 * (`perfBatch.averageByTimestamp` — 결측 호스트는 분모에서 제외).
 *
 * 반환 { series: Map&lt;moref, Map&lt;counterId,[{t,v}]&gt;&gt;, cpuId, memId, intervalSec }.
 * 카운터가 없으면 해당 id 는 null 이고 호출자가 '수집 없음' 으로 표시한다(0 으로 채우지 않는다).
 */
export async function fetchHostsPerfSeries(vc, morefs, interval, { start, end, chunkSize = 20 } = {}) {
  const intervalId = PERF_INTERVALS[interval] || PERF_INTERVALS.day;
  const refs = [...new Set((morefs || []).filter(Boolean).map(String))];
  const merged = new Map();
  if (!refs.length) return { series: merged, cpuId: null, memId: null, intervalSec: intervalId };
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const cpuId = map.get('cpu.usage.average') || null;
    const memId = map.get('mem.usage.average') || null;
    const ids = [cpuId, memId].filter(Boolean);
    if (!ids.length) return { series: merged, cpuId, memId, intervalSec: intervalId };
    // realtime(20초) 구간은 startTime/endTime 대신 maxSample 로 최근 구간을 받는다 — vCenter 의
    // 실시간 버퍼는 약 1시간뿐이라 과거 시각을 주면 빈 응답이 온다.
    const rt = interval === 'realtime';
    const startTime = rt || !start ? null : new Date(start).toISOString();
    const endTime = rt || !end ? null : new Date(end).toISOString();
    const size = Math.max(1, Math.min(60, Number(chunkSize) || 20));
    for (let i = 0; i < refs.length; i += size) {
      const chunk = refs.slice(i, i + size);
      const byRef = await c.queryEntitiesPerfBatch('HostSystem', ids, chunk, intervalId, {
        startTime, endTime, maxSample: rt ? 180 : 0,
      });
      for (const [ref, v] of byRef) merged.set(ref, v);
      if (i + size < refs.length) await yieldTurn();
    }
    return { series: merged, cpuId, memId, intervalSec: intervalId };
  } finally {
    await c.logout();
  }
}

/**
 * VM 여러 대의 사용률 **시계열**(v2.741 감사 LEFT-03) — 회수 대상(Optimization) 스파크라인용. fetchHostsPerfSeries 와 같은 모양:
 * 로그인 1회 · 청크당 QueryPerf 1회(queryEntitiesPerfBatch) · 청크 사이 양보.
 *
 * 왜: `/tools/waste/spark` 는 보이는 행마다 fetchVmMetric(= 새 클라이언트 → login → 카탈로그 → QueryPerf → logout)을 불러
 * **자격증명이 맞으면 VM 마다 로그인**했다(라우트 주석이 v2.733 에 미해결로 적어 둔 것). 고RTT(800ms+) vCenter 에서 24행이면
 * 왕복 70여 회다. 점 변환은 단건 경로와 **같은 함수**(entityMetricPoints — -1 → null)이고 interval·카운터도 같다 —
 * 결과가 단건 경로와 같아야 한다(테스트가 가짜 vCenter 로 대조한다).
 *
 * 한 청크의 QueryPerf 가 실패하면(삭제된 VM 하나가 ManagedObjectNotFound 로 그 요청을 통째로 실패시킨다) **같은 세션에서** 그
 * 청크의 VM 을 하나씩 다시 묻는다 — 예전 단건 경로처럼 '그 VM 만 실패'. 자격증명 거부(authFailed)는 그대로 던진다(호출자의
 * 인증 정지 기록이 받는다). 카운터가 없으면 전 VM 이 실패다(errors 에 사유).
 *
 * 반환 { points: Map<moref, [{t,v}]>, errors: Map<moref, string>, counter, unit, intervalSec }.
 * points 에 없는 moref 는 그 VM 의 값이 오지 않은 것이다(빈 배열과 같다 — 호출자가 null 로 다룬다).
 */
export async function fetchVmsPerfSeries(vc, morefs, type, interval, { start, end, chunkSize = 20 } = {}) {
  const cfg = PERF_COUNTERS[type];
  if (!cfg) throw new Error(`지원하지 않는 지표: ${type}`);
  const intervalId = PERF_INTERVALS[interval] || 20;
  const refs = [...new Set((morefs || []).filter(Boolean).map(String))];
  const points = new Map();
  const errors = new Map();
  const base = { points, errors, counter: cfg.key, unit: cfg.unit, intervalSec: intervalId };
  if (!refs.length) return base;
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const map = await c.perfCounterMap();
    const counterId = map.get(cfg.key);
    if (!counterId) throw new Error(`vCenter에 카운터가 없습니다: ${cfg.key}`);
    // 단건 경로(fetchEntityMetric)와 같은 질의 — 기간을 주면 startTime/endTime, 아니면 그 interval 의 이동 창(realtime 만 최근 180표본).
    const startTime = start ? new Date(start).toISOString() : null;
    const endTime = end ? new Date(end).toISOString() : null;
    const maxSample = (!startTime && interval === 'realtime') ? 180 : 0;
    const q = (chunk) => c.queryEntitiesPerfBatch('VirtualMachine', [counterId], chunk, intervalId, { startTime, endTime, maxSample });
    const put = (byRef, chunk) => {
      for (const ref of chunk) {
        const raw = byRef.get(ref)?.get(String(counterId));
        if (raw) points.set(ref, entityMetricPoints(raw, cfg.div));
      }
    };
    const size = Math.max(1, Math.min(60, Number(chunkSize) || 20));
    for (let i = 0; i < refs.length; i += size) {
      const chunk = refs.slice(i, i + size);
      try {
        put(await q(chunk), chunk);
      } catch (err) {
        if (err?.authFailed) throw err;
        const msg = String(err?.message || err).slice(0, 300);
        // 시한·중단은 VM 탓이 아니다 — 하나씩 다시 물으면 청크 크기만큼 시한을 더 기다린다(그 청크는 실패로 남긴다).
        const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError' || /aborted|timed? ?out|timeout/i.test(msg);
        if (chunk.length === 1 || slow) { for (const ref of chunk) errors.set(ref, msg); continue; }
        // 그 청크만 하나씩(같은 세션) — 한 VM 의 실패가 다른 VM 을 비우지 않게.
        for (const ref of chunk) {
          try { put(await q([ref]), [ref]); } catch (e1) {
            if (e1?.authFailed) throw e1;
            errors.set(ref, String(e1?.message || e1).slice(0, 300));
          }
        }
      }
      if (i + size < refs.length) await yieldTurn();
    }
    return base;
  } finally {
    await c.logout();
  }
}

/**
 * Trigger VMware Tools upgrade on the given VM MoRefs. Returns per-VM result.
 * v2.743(감사 VC-03): `login(c)` 를 넘기면 그것으로 로그인한다 — 라우트가 주문형 로그인 문(vcenter/dsBrowse.js onDemandLogin)을
 *   넘겨 비활성·점검중·엣지 위임 vCenter 를 막고 거부를 주 폴러의 정지 기록에 올린다. 이 모듈은 dsBrowse.js 를 import 하지 않는다
 *   (dsBrowse 가 이 모듈을 import 한다 — 순환). 생략하면 예전처럼 바로 로그인한다.
 */
export async function upgradeVmTools(vc, morefs, { login = null } = {}) {
  const c = new VimSoapClient(vc);
  await (typeof login === 'function' ? login(c) : c.login());
  const results = [];
  try {
    for (const ref of morefs) {
      try {
        // UpgradeTools_Task — installerOptions omitted (use defaults).
        await c.callRaw(`<UpgradeTools_Task xmlns="urn:vim25"><_this type="VirtualMachine">${ref}</_this></UpgradeTools_Task>`);
        results.push({ ref, ok: true });
      } catch (err) {
        results.push({ ref, ok: false, error: err.message });
      }
    }
  } finally {
    await c.logout();
  }
  return results;
}

/**
 * vCenter 이벤트 로그를 수집한다(장기 보관용). vim25 EventManager의 EventHistoryCollector를
 * 생성해 beginTime(sinceTs) 이후 이벤트를 페이지 단위로 읽는다. max 상한까지.
 * 반환: [{ key, ts, type, severity, user, entity, message }] (오래된 → 최신).
 *
 * v2.765(로그 수집 지연 — 실서버 OC2 13일 정체): 반환 배열에 **왜 멈췄는지**를 싣는다(JSON 에는 실리지 않는 배열 속성).
 *   `ended` = 'empty'(더 없음 — 온전) | 'max'(상한) | 'pages'(쪽 수 한도 — 상한보다 적게 읽었어도 온전하지 않다) | 'aborted'(데드라인).
 *   데드라인(signal)에 걸리면 예전처럼 **던지지 않고** 그때까지 읽은 것을 돌려준다 — 예전에는 60초 시한이 200쪽을 못 끝내면 읽은 40,000건을
 *   통째로 버려 진행이 0 이었다(상한을 올릴수록 더 자주). 정리(DestroyCollector·Logout)는 신호와 무관하게 보낸다.
 *   필터: `userNames`(EventFilterSpecByUsername — 그 계정의 이벤트만 · Veeam 전용 수집기) · `eventTypeIds`(종류). 둘 다 없으면 전량.
 * v2.765(1-c · 재검토): `onBatch(events, { final, ended, batches })`(async) 가 있으면 **한 세션·한 컬렉터로 계속 읽으며** `batchSize`(기본 EVENT_BATCH_ROWS)마다
 *   콜백에 넘기고 비운다 — 회차마다 로그인·CreateCollector 를 다시 하던 따라잡기(40회차 = 로그인 40회/10분)를 없앤다. 이 모드에서는 `max`·쪽 수 한도를
 *   쓰지 않고 `budgetMs`(시간 예산 → ended 'budget')·신호(ended 'aborted')·빈 쪽(ended 'empty')으로 끝난다. 마지막 묶음은 비어 있어도 `final:true` 로
 *   한 번 넘긴다(호출부가 완결 시각을 기록할 수 있게). 중간 묶음의 ended 는 'batch'. 콜백이 던지면 수집을 멈추고(정리는 하고) 그대로 올린다 —
 *   호출부는 그때까지 넘겨받은 묶음의 커서를 유지한다. 반환 배열은 비어 있고 `read`(읽은 총수)·`batches` 를 싣는다.
 * v2.765(2-a): 신호가 끊긴 뒤의 정리(DestroyCollector·Logout)는 `cleanupTimeoutMs`(기본 5초)로 짧게 — 건별 시한(30초)×2 를 기다리면 부분 결과가
 *   폴러의 유예(15초)를 넘겨 버려졌다(재현: 정리 2초 지연 vs 유예 0.6초 → 읽은 15건 거부).
 */
export const EVENT_BATCH_ROWS = 2000;
export const CLEANUP_TIMEOUT_MS = 5_000;
export async function collectVCenterEvents(vc, { sinceTs = Date.now() - 86_400_000, max = 5000, pageSize = 200, signal = null, userNames = null, eventTypeIds = null,
  onBatch = null, batchSize = EVENT_BATCH_ROWS, budgetMs = null, cleanupTimeoutMs = CLEANUP_TIMEOUT_MS } = {}) {
  // v2.598 T2598-02: 폴러의 데드라인 신호를 SOAP 요청에 건다 — 예전엔 데드라인이 결과만 포기해 버려진 세션이
  // ReadNextEvents 를 끝까지 돌았다(v2.417 '세션을 실제로 끊는다' 규약). 정리(DestroyCollector·Logout)는 신호와 무관하게 보낸다.
  const c = new VimSoapClient(vc, { signal });
  const stream = typeof onBatch === 'function';
  const batchRows = Math.max(1, Math.floor(Number(batchSize)) || EVENT_BATCH_ROWS);
  const deadlineAt = stream && Number(budgetMs) > 0 ? Date.now() + Number(budgetMs) : null;
  await c.login();
  let collector = null;
  const out = [];
  out.ended = 'empty';
  let read = 0; let batches = 0;
  // 스트림: 지금까지 모은 묶음을 콜백에 넘기고 비운다(배열 속성 ended 는 중간 'batch' · 마지막은 실제 종료 사유).
  const flush = async (final) => {
    const batch = out.splice(0, out.length);
    batch.ended = final ? out.ended : 'batch';
    batches++;
    await onBatch(batch, { final, ended: batch.ended, batches });
  };
  try {
    if (!c.sc.eventManager) { if (stream) await flush(true); return out; }
    const createXml = await c.callRaw(
      `<CreateCollectorForEvents xmlns="urn:vim25"><_this type="EventManager">${c.sc.eventManager}</_this>` +
      `<filter>${eventFilterXml(sinceTs, { userNames, eventTypeIds })}</filter></CreateCollectorForEvents>`);
    collector = /<returnval[^>]*>([^<]+)<\/returnval>/.exec(createXml)?.[1];
    if (!collector) { if (stream) await flush(true); return out; }
    const cRef = escXml(collector);
    // ReadNextEvents 로 forward 읽기(오래된→최신). 빈 페이지 또는 max 도달 시 종료(스트림은 빈 쪽·예산·신호).
    let guard = 0;
    for (; stream || (guard < EVENT_PAGES_MAX && out.length < max); guard++) {
      if (signal?.aborted) { out.ended = 'aborted'; break; }
      // 예산은 첫 쪽을 읽은 뒤부터 본다 — 로그인·CreateCollector 가 느린 vCenter 도 주기마다 최소 한 쪽은 나아간다.
      if (deadlineAt != null && guard > 0 && Date.now() >= deadlineAt) { out.ended = 'budget'; break; }
      const want = stream ? Math.min(pageSize, batchRows - out.length) : Math.min(pageSize, max - out.length);
      let xml;
      try {
        xml = await c.callRaw(
          `<ReadNextEvents xmlns="urn:vim25"><_this type="EventHistoryCollector">${cRef}</_this><maxCount>${want}</maxCount></ReadNextEvents>`);
      } catch (e) {
        if (signal?.aborted) { out.ended = 'aborted'; break; }   // 데드라인 — 읽은 만큼 돌려준다
        throw e;
      }
      const events = parseEventsXml(xml);
      if (!events.length) break;
      pushAll(out, events);
      read += events.length;
      if (stream && out.length >= batchRows) await flush(false);
    }
    if (!stream && out.ended !== 'aborted') {
      if (out.length >= max) out.ended = 'max';
      else if (guard >= EVENT_PAGES_MAX) out.ended = 'pages';
    }
    if (stream) await flush(true);
  } finally {
    // v2.765(2-a): 신호가 끊긴 뒤의 정리는 짧은 시한으로(부분 결과가 유예 안에 돌아가게). 평상시는 건별 시한 그대로.
    const cleanup = signal?.aborted ? { ignoreExternal: true, timeoutMs: Math.max(1, Math.floor(Number(cleanupTimeoutMs)) || CLEANUP_TIMEOUT_MS) } : { ignoreExternal: true };
    if (collector) await c.callRaw(`<DestroyCollector xmlns="urn:vim25"><_this type="EventHistoryCollector">${escXml(collector)}</_this></DestroyCollector>`, cleanup).catch(() => {});
    await c.logout(cleanup).catch(() => {});
  }
  if (stream) { out.read = read; out.batches = batches; }
  return out;
}
/** 한 수집에서 읽는 ReadNextEvents 쪽 수 한도(onBatch 없는 호출만) — logs/poller.js COLLECTOR_MAX_EVENTS(쪽 수 × 쪽 크기)가 이 값에 기댄다. */
export const EVENT_PAGES_MAX = 200;
/** EventFilterSpec 본문(순수) — time → userName → eventTypeId 순서(vim25 XSD 순서를 지켜야 한다). 계정은 50개·200자까지. */
export function eventFilterXml(sinceTs, { userNames = null, eventTypeIds = null } = {}) {
  let x = `<time><beginTime>${new Date(sinceTs).toISOString()}</beginTime></time>`;
  const users = Array.isArray(userNames) ? userNames.map((u) => String(u ?? '').trim().slice(0, 200)).filter(Boolean).slice(0, 50) : [];
  if (users.length) x += `<userName><systemUser>false</systemUser>${users.map((u) => `<userList>${escXml(u)}</userList>`).join('')}</userName>`;
  const types = Array.isArray(eventTypeIds) ? eventTypeIds.map((t) => String(t ?? '').trim()).filter((t) => /^[\w.]{1,120}$/.test(t)).slice(0, 50) : [];
  for (const t of types) x += `<eventTypeId>${t}</eventTypeId>`;
  return x;
}

// XML 특수문자 이스케이프(collector moref가 &<> 포함 가능).
function escXml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

/**
 * 데이터스토어 용량 · 여유 · 사용량(SOAP summary.*) — 순수.
 * 91회차 ⓒ(89회차 결정 — 권장안): 용량을 못 읽으면 0 이 아니라 null(REST 폴백 v2.733 C2-06 과 같은 규칙 — 루트 '못 읽은 값은 0 이 아니다').
 *   예전 `num()` 은 '0 GB 데이터스토어' 를 만들어 사용량 미상(store.dsUsageUnknownOf — capacityGB === null 또는 > 0)에서도 빠졌다.
 *   용량을 모르면 여유 · 사용량도 판정하지 않는다(REST 와 같이).
 * v2.598 VC2598-07: freeSpace 가 없으면(접근 불가 DS 등) 예전엔 여유 0 → 사용량 = 전체 = **100% · critical 알람**이 됐다.
 *   못 읽은 여유는 null 이고 사용량·사용률도 null 이다(REST 폴백 v2.597 C2597-08 과 같은 규칙).
 */
export function soapDatastoreSpace(p) {
  const capBytes = numOrNull(p?.['summary.capacity']);
  const capacityGB = capBytes == null ? null : Math.round(capBytes / 1024 ** 3);
  const freeRaw = p?.['summary.freeSpace'];
  const freeKnown = capacityGB != null && freeRaw != null && freeRaw !== '' && Number.isFinite(Number(freeRaw));
  const freeGB = freeKnown ? Math.round(Number(freeRaw) / 1024 ** 3) : null;
  const usedGB = freeKnown ? Math.max(0, capacityGB - freeGB) : null;
  return { capacityGB, freeGB, usedGB, usagePct: usedGB == null || !(capacityGB > 0) ? null : pct(usedGB, capacityGB) };
}

/** ReadNextEvents 응답의 <returnval> 블록들을 파싱. */
export function parseEventsXml(xml) {
  const out = [];
  // 89회차 F2: returnval 경계 · 태그 본문 찾기는 선형(returnvalBlocks · firstTagInner — 예전 정규식과 같은 결과). 닫히지 않은 태그 반복에 2차였다
  //   (실측 200KB: 블록 0.33초 · 한 블록 안 `<key` 반복 2.2초).
  for (const { attrs, body } of returnvalBlocks(xml, { wordBoundary: true })) {
    const type = /xsi:type="([^"]+)"/.exec(attrs)?.[1] || /(?:^|\s)type="([^"]+)"/.exec(attrs)?.[1] || 'Event';
    const pick = (tag) => firstTagInner(body, tag);
    const key = pick('key');
    const createdTime = pick('createdTime');
    const userName = (pick('userName') || '').trim();
    const message = (pick('fullFormattedMessage') || '').replace(/\s+/g, ' ').trim();
    // 엔티티명: vm/host/computeResource/datacenter 중 첫 <name>.
    let entity = '';
    for (const tag of ['vm', 'host', 'computeResource', 'dvs', 'datastore', 'network', 'datacenter']) {
      const blk = pick(tag);
      if (blk) { const n = /<name\b[^>]*>([^<]*)<\/name>/.exec(blk)?.[1]; if (n) { entity = n; break; } }
    }
    // 심각도: 명시 <severity> 우선, 없으면 타입명으로 추정.
    const sev = (pick('severity') || '').trim().toLowerCase();
    const severity = sev || (/error|fail|fault|cannot|lost|down/i.test(type) ? 'error' : /warn/i.test(type) ? 'warning' : 'info');
    out.push({
      key: key || null,
      ts: createdTime ? Date.parse(createdTime) : Date.now(),
      type: type.replace(/^.*:/, ''),
      severity: ['error', 'warning', 'info'].includes(severity) ? severity : (severity === 'red' ? 'error' : severity === 'yellow' ? 'warning' : 'info'),
      user: xmlUnescape(userName),
      entity: xmlUnescape(entity),
      message: xmlUnescape(message.slice(0, 1000)),
      // v2.702(A7·A8): 이동·구성 변경·권한 이벤트만 상세(출발/도착 호스트·DS, 변경 원문, 주체·역할) — 그 밖은 null.
      detail: detailJson(eventDetail(type, body)),
    });
  }
  return out;
}

// XML 엔티티 복원 — '&' 포함 VM/호스트/폴더 이름·주석이 '&amp;' 그대로 스냅샷에 실리면
// 화면 표기가 깨지고, 사용자 입력 원본 이름과의 매칭(placement 이름→MoRef, 검색)이 실패한다.
// xmlUnescape / parseObjectContent는 soapParse.js로 이동(워커 재사용). 위에서 import·re-export.

const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const pct = (used, total) => (total > 0 ? Math.round((used / total) * 100) : 0);
/**
 * v2.783(점검 Q1 J-B1): 구동 VM 의 CPU·메모리 사용률 — 못 읽은 값은 0 이 아니라 null.
 *   예전에는 호스트 경로와 같은 `pct(num(raw), total)` 을 써서 ① 끊긴 호스트(vCenter 가 quickStats 를 0·빈 값으로 줌)
 *   ② quickStats 결측 ③ 분모 0(호스트 MHz 모름·numCpu/memMB 0) 이 전부 **0%** 가 됐다 — VM 분포 0~5% 칸·/vms 평균·유휴 VM 후보·
 *   축소 후보에 '거짓 0' 으로 섞였다(호스트는 store.usageReadable 로 같은 상태를 '못 읽음' 으로 뺀다).
 *   ⚠ 보고된 0 은 값이다(sampler.js 규약 — numOrNull 은 0 을 지킨다). ⚠ 호스트 경로가 쓰는 `pct` 는 바꾸지 않는다.
 * @param {unknown} rawUsed  quickStats 원값(MHz 또는 MB)
 * @param {number} total     분모(numCpu × 호스트 코어당 MHz, 또는 memMB)
 * @param {boolean} readable VM·호스트가 연결돼 있어 quickStats 를 믿을 수 있는가
 * @returns {number|null}
 */
export function vmUsagePctOrNull(rawUsed, total, readable = true) {
  if (!readable) return null;
  const used = numOrNull(rawUsed);
  if (used == null || !(total > 0)) return null;
  return Math.round((used / total) * 100);
}
// v2.719(감사 B1-09): 바이트 → GB, 못 읽은 값은 null(0 이면 '디스크 0GB' 라는 거짓이 되고 비용 배분의 '용량 모름' 경로가 막힌다).
const gbOrNull = (v) => { const n = numOrNull(v); return n == null ? null : Math.round(n / 1024 ** 3); };
/**
 * 54회차 F5: 호스트 용량(summary.hardware 의 코어 · 코어당 MHz · 메모리 바이트) — 못 읽었거나(속성 없음 · 빈 값 · 수 아님) 0 이하면 **null**.
 *   예전에는 `num()` 이 그 셋을 0 으로 실어 `store.hostCapacityKnown`(셋 다 수인가)을 통과했다 — 용량을 모르는 호스트가 '코어 0 · 메모리 0' 으로
 *   용량 합 · 가상화율 · 오버커밋 알림의 분모에 섞였다(REST 폴백 C2-06 이 고친 것과 같은 모양). 0 코어 · 0MHz · 0MB 호스트는 실재하지 않아 '비정상 = 못 읽음' 이다.
 *   ⚠ 실 vCenter 가 끊긴 호스트에 무엇을 주는지는 이 환경에서 확인하지 못했다 — 이 함수는 '없음 · 비정상' 입력의 처리만 정한다.
 * @param {Record<string, unknown>} p  HostSystem 속성(parseObjectContent 결과)
 * @returns {{cores:number|null, mhz:number|null, cpuTotalMhz:number|null, memTotalMB:number|null}}
 */
export function hostCapacityOf(p = {}) {
  const pos = (v) => { const n = numOrNull(v); return n != null && n > 0 ? n : null; };
  const cores = pos(p['summary.hardware.numCpuCores']);
  const mhz = pos(p['summary.hardware.cpuMhz']);
  const memBytes = pos(p['summary.hardware.memorySize']);
  const memMB = memBytes == null ? null : Math.round(memBytes / 1048576);
  return { cores, mhz, cpuTotalMhz: cores != null && mhz != null ? cores * mhz : null, memTotalMB: memMB > 0 ? memMB : null };
}

// v2.719(감사 S1-01): 부가 갱신(구성·호스트·경합·DS·클러스터·태그)은 vCenter 수집 데드라인 안에서만 돈다.
//   각 갱신의 자체 예산 합(약 115초)이 데드라인(최소 90초)보다 커서, 고RTT vCenter 에서 부가 갱신이 본 인벤토리까지
//   데드라인 실패로 만들 수 있었다. 끝난 뒤 할 일(VM 조립·솔루션·라이선스 조회)을 위해 여유를 남기고, 남은 시간이
//   하한보다 적으면 그 갱신을 건너뛰고 사유를 남긴다(직전 캐시 값은 그대로 싣는다).
export const AUX_RESERVE_MS = 15_000;
export const AUX_MIN_MS = 3_000;
/** store.vcDeadlineMs 와 같은 식(순환 import 를 피하려고 여기에 둔다 — 테스트가 두 값을 대조한다). */
export const collectDeadlineMs = (vc) => Math.max(90_000, effectiveRequestTimeoutMs(vc?.timeoutMs, 30_000) * 3);
/** 부가 갱신 하나에 줄 예산(ms). 남은 시간이 하한 미만이거나 신호가 끊겼으면 null(= 건너뜀). */
export function auxBudgetMs(deadlineAt, ownMs, now = Date.now(), signal = null) {
  if (signal?.aborted) return null;
  const left = deadlineAt - AUX_RESERVE_MS - now;
  if (!(left >= AUX_MIN_MS)) return null;
  return Math.min(ownMs, left);
}

/**
 * Collect a normalized snapshot (same shape as the mock generator) from one
 * vCenter via SOAP. Throws on connection/login failure so the caller can fall
 * back to the REST collector.
 * opts.deadlineAt — 이 수집의 데드라인 시각(없으면 지금 + collectDeadlineMs). 부가 갱신 예산의 기준(v2.719 S1-01).
 */
export async function collectFromVCenterSoap(vc, { signal = null, deadlineAt = Date.now() + collectDeadlineMs(vc) } = {}) {
  const auxSkipped = [];
  // 부가 갱신 실행기 — 예산을 데드라인에 맞추고, 모자라면 건너뛴 사유를 남긴다(조용히 빼지 않는다).
  const runAux = async (kind, label, ownMs, fn) => {
    const b = auxBudgetMs(deadlineAt, ownMs, Date.now(), signal);
    if (b == null) {
      const reason = signal?.aborted ? 'aborted' : 'deadline';
      auxSkipped.push({ kind, reason });
      console.warn(`[collect] ${vc.id} ${label} 갱신 건너뜀: ${reason === 'aborted' ? '수집이 중단됨' : '수집 데드라인까지 남은 시간이 부족함'}(직전 값 유지 · 다음 주기에 다시 시도)`);
      return { skipped: reason };
    }
    try { return await fn(b); } catch (err) { console.warn(`[collect] ${vc.id} ${label} 갱신 건너뜀: ${err.message}`); return null; }
  };
  const c = new VimSoapClient(vc, { signal });
  await c.login();
  try {
    // v2.742(감사 VC-05): 클러스터 이름은 데이터센터 안에서만 유일하다 — 같은 vCenter 의 다른 데이터센터에 같은 이름 클러스터가 있으면
    //   이름만으로는 섞인다. 클러스터의 parent 와 Datacenter 이름을 함께 받아 호스트에 클러스터 moref·vSphere 데이터센터 이름을 싣는다
    //   (속성 2개 · 데이터센터 수만큼의 객체 — 같은 retrieveProperties 라 왕복은 늘지 않는다).
    const INV_TYPES = [
      'HostSystem', 'VirtualMachine', 'Datastore', 'ClusterComputeResource',
      'Network', 'DistributedVirtualPortgroup', 'Folder', 'ResourcePool', 'Datacenter',
    ];
    const INV_SPECS = [
      { type: 'Folder', paths: ['name', 'parent'] },
      { type: 'ClusterComputeResource', paths: ['name', 'parent'] },
      // v2.820: parent 추가 — 폴더 안 데이터센터의 전체 경로(Bareos VMware 플러그인의 dc). 데이터센터는 몇 개뿐이라 응답이 거의 늘지 않는다.
      // 서비스 인벤토리(vCenter 폴더 그대로): vmFolder — 데이터센터의 'vm' 뿌리 폴더 ref(vmFolders.js 가 VM 폴더 목록을 만든다).
      { type: 'Datacenter', paths: ['name', 'parent', 'vmFolder'] },
      { type: 'HostSystem', paths: [
        'name', 'parent', 'runtime.connectionState', 'runtime.powerState', 'runtime.inMaintenanceMode',
        // v2.556: cpuModel 추가(사용자 요청 — 호스트 상세에 CPU 모델명). 같은 retrieveProperties
        // 에 필드 하나를 더하는 것이라 **SOAP 왕복은 늘지 않는다**(문자열 1개/호스트).
        'summary.hardware.numCpuCores', 'summary.hardware.numCpuPkgs', 'summary.hardware.numCpuThreads', 'summary.hardware.cpuMhz', 'summary.hardware.cpuModel', 'summary.hardware.memorySize',
        'summary.config.product.version', 'summary.config.product.build', 'config.graphicsInfo',
        'config.pciPassthruInfo', 'hardware.pciDevice',
        'summary.hardware.vendor', 'summary.hardware.model', 'summary.hardware.otherIdentifyingInfo', 'config.storageDevice.hostBusAdapter',
        'runtime.healthSystemRuntime.systemHealthInfo.numericSensorInfo',
        'summary.managementServerIp', 'config.network.vnic', 'config.network.pnic',
        // v3.6.0(IP 관리 재설계 묶음 다 — 호스트명 대조): ESXi 에 설정된 호스트명 · 도메인. 같은 조회에 속성 하나라 SOAP 왕복은 늘지 않는다.
        'config.network.dnsConfig',
        'summary.quickStats.overallCpuUsage', 'summary.quickStats.overallMemoryUsage',
        // v2.706(C4): 부팅 시각 — '유지보수 모드 없이 재부팅된 호스트(PSOD·정전 후보)' 판정. 시각 하나라 응답이 거의 늘지 않는다.
        'runtime.bootTime'] },
      { type: 'ResourcePool', paths: ['name'] },
      { type: 'VirtualMachine', paths: [
        'name', 'runtime.host', 'parent', 'resourcePool', 'runtime.powerState', 'summary.config.numCpu', 'summary.config.memorySizeMB',
        'summary.config.guestFullName', 'summary.config.template', 'summary.quickStats.overallCpuUsage', 'summary.quickStats.guestMemoryUsage',
        'summary.storage.committed', 'summary.storage.uncommitted', 'guest.ipAddress', 'guest.net', 'guest.ipStack', 'guest.toolsRunningStatus',
        'guest.toolsVersion', 'guest.toolsVersionStatus2', 'config.annotation', 'snapshot', 'layoutEx.file',
        // 버전/패치 준수·좀비 탐지용(추가 SOAP 왕복 없음): VM 하드웨어 버전(vmx-NN)과
        // 연결 상태(orphaned/inaccessible/invalid = 고아·방치 VM 판별).
        'config.version', 'runtime.connectionState',
        // v2.887(서비스 인벤토리): VM 키 — instanceUuid 는 vCenter 안에서 유일(키는 vcenterId 와 함께 쓴다). moref 는 재등록·이동에 바뀐다.
        'config.instanceUuid'] },
      { type: 'Datastore', paths: ['name', 'summary.type', 'summary.capacity', 'summary.freeSpace', 'summary.accessible', 'info'] },
      { type: 'Network', paths: ['name'] },
      { type: 'DistributedVirtualPortgroup', paths: ['name'] },
    ];
    // v2.705(B1): VC_WAIT_UPDATES=true 면 오래 사는 별도 세션의 PropertyCollector 필터로 '바뀐 것만' 받는다(기본 꺼짐).
    //   실패하면 그 주기는 예전 전체 조회로 받는다 — 증분 경로가 수집을 막지 않는다. 어느 쪽으로 받았는지 invFetch 로 밝힌다.
    let objs = null;
    let invFetch = { mode: 'full' };
    if (config.vcWaitUpdates) {
      try {
        objs = await inventoryViaUpdates(vc, INV_TYPES, INV_SPECS, { makeClient: (v) => new VimSoapClient(v), signal });
        invFetch = { mode: 'updates', ...(updateSessionStatus().sessions[vc.id]?.stats || {}) };
      } catch (err) {
        if (signal?.aborted) throw err;
        invFetch = { mode: 'full', updatesError: String(err?.message || err).slice(0, 200) };
      }
    }
    if (!objs) objs = await c.retrieveProperties(await c.createContainerView(INV_TYPES), INV_SPECS);

    const clusterName = new Map();
    for (const o of objs) if (o.type === 'ClusterComputeResource') clusterName.set(o.ref, o.props.name);
    const poolName = new Map();
    for (const o of objs) if (o.type === 'ResourcePool') poolName.set(o.ref, o.props.name);

    // Folder hierarchy → resolve each VM's folder path (vSphere "VMs & Templates").
    const folderByRef = new Map(); // ref -> { name, parent }
    for (const o of objs) if (o.type === 'Folder') folderByRef.set(o.ref, { name: o.props.name, parent: o.props.parent });
    // v2.742(감사 VC-05): 클러스터 → vSphere 데이터센터 이름(cluster.parent → 호스트 폴더(하위 폴더 포함) → Datacenter).
    //   못 따라가면 null(지어내지 않는다). 포탈의 'DataCenter'(법인 묶음)와 다른 개념이라 필드 이름을 vcDatacenter 로 둔다.
    const dcName = new Map();
    for (const o of objs) if (o.type === 'Datacenter') dcName.set(o.ref, o.props.name);
    // v2.820: VM 의 정확한 위치(vmPlacement) — 데이터센터 ref → { name, parent }.
    const dcByRef = new Map();
    for (const o of objs) if (o.type === 'Datacenter') dcByRef.set(o.ref, { name: o.props.name, parent: o.props.parent });
    const clusterDc = new Map();
    for (const o of objs) {
      if (o.type !== 'ClusterComputeResource') continue;
      let cur = o.props.parent; let guard = 0;
      while (cur && folderByRef.has(cur) && guard++ < 32) cur = folderByRef.get(cur).parent;
      clusterDc.set(o.ref, (cur && typeof dcName.get(cur) === 'string' && dcName.get(cur)) || null);
    }
    const folderPath = (ref) => {
      const parts = [];
      let cur = ref; let guard = 0;
      while (cur && folderByRef.has(cur) && guard++ < 32) {
        const f = folderByRef.get(cur);
        if (f.name && f.name !== 'vm' && f.name !== 'Datacenters') parts.unshift(f.name);
        cur = f.parent;
      }
      return parts.length ? parts.join('/') : 'vm';
    };

    const hostMeta = new Map(); // ref -> { name, cpuMhzPerCore }
    const hostByRef = new Map(); // ref -> host object
    const hosts = [];
    for (const o of objs.filter((x) => x.type === 'HostSystem')) {
      const p = o.props;
      // 54회차 F5: 못 읽은 용량은 null(hostCapacityOf) — store.hostCapacityKnown 이 거짓이 되어 용량 합 · 비율에서 빠지고 '미상 N대' 로 센다.
      //   사용률은 분모(총량)를 모르면 null 이다(예전 pct(x, 0) = 0% 라는 거짓). 사용량(quickStats)의 처리는 예전 그대로.
      const { cores, mhz, cpuTotalMhz, memTotalMB } = hostCapacityOf(p);
      const cpuUsageMhz = num(p['summary.quickStats.overallCpuUsage']);
      const memUsageMB = num(p['summary.quickStats.overallMemoryUsage']);
      const maint = p['runtime.inMaintenanceMode'] === 'true';
      const conn = p['runtime.connectionState'];
      hostMeta.set(o.ref, { name: p.name, cpuMhzPerCore: mhz });
      const host = {
        id: `${vc.id}:${o.ref}`,
        vcenterId: vc.id,
        name: p.name,
        cluster: clusterName.get(p.parent) || 'standalone',
        // v2.742(감사 VC-05): 클러스터 moref — 같은 이름 클러스터를 가른다. 독립 호스트(ComputeResource 아래)는 null.
        //   vcDatacenter 는 그 클러스터의 vSphere 데이터센터 이름(모르면 null).
        clusterRef: clusterName.has(p.parent) ? p.parent : null,
        vcDatacenter: clusterName.has(p.parent) ? (clusterDc.get(p.parent) ?? null) : null,
        connectionState: conn === 'connected' ? (maint ? 'MAINTENANCE' : 'CONNECTED') : 'DISCONNECTED',
        powerState: (p['runtime.powerState'] || '').toUpperCase().includes('ON') ? 'POWERED_ON' : 'POWERED_OFF',
        cpuCores: cores,
        cpuTotalMhz,
        cpuUsageMhz,
        cpuUsagePct: cpuTotalMhz == null ? null : pct(cpuUsageMhz, cpuTotalMhz),
        memTotalMB,
        memUsageMB,
        memUsagePct: memTotalMB == null ? null : pct(memUsageMB, memTotalMB),
        cpuThreads: num(p['summary.hardware.numCpuThreads']) || cores,   // 54회차 F5: 스레드 · 코어 둘 다 못 읽으면 null(예전 0)
        // v2.703(A13): 소켓 수 — 코어 라이선스(소켓당 최소 16코어) 산정. 못 읽으면 null(1 소켓으로 지어내지 않는다).
        cpuSockets: Number(p['summary.hardware.numCpuPkgs']) > 0 ? Number(p['summary.hardware.numCpuPkgs']) : null,
        // CPU 모델명(예: 'Intel(R) Xeon(R) Gold 6338 CPU @ 2.00GHz'). 못 받으면 빈 문자열 —
        // 화면이 '—' 로 표시한다(모델명을 코어 수나 클럭으로 추측해 지어내지 않는다).
        cpuModel: String(p['summary.hardware.cpuModel'] || '').trim(),
        // v2.706(C4): 부팅 시각(ms) — 못 읽으면 null(지금 시각으로 지어내지 않는다).
        bootTime: (() => { const t = Date.parse(p['runtime.bootTime'] || ''); return Number.isFinite(t) ? t : null; })(),
        version: p['summary.config.product.version'] || '',
        build: p['summary.config.product.build'] || '',
        // 게스트 파일 회수용: vCenter 실제 IP(호스트가 보고) + ESXi 관리 IP(vmk).
        mgmtServerIp: p['summary.managementServerIp'] || '',
        mgmtIp: (/<ipAddress[^>]*>([^<]+)<\/ipAddress>/.exec(p['config.network.vnic'] || '')?.[1]) || '',
        // v3.6.0(IP 관리 재설계 묶음 다 — 서버 보기 · 스캔 대역 후보): vmk 전체(관리 · vMotion · vSAN · 스토리지). 이미 받는 vnic 속성이라 왕복 0.
        vmks: parseVmks(p['config.network.vnic']),
        // v3.6.0(호스트명 대조 'OS' 칸): ESXi 자신에 설정된 호스트명(config.network.dnsConfig.hostName). 못 읽으면 null(이름을 지어내지 않는다).
        ...hostDnsName(p['config.network.dnsConfig']),
        gpus: (() => {
          const gfx = parseGpus(p['config.graphicsInfo']);
          // vGPU/vSGA로 이미 잡힌 물리 GPU(pciId)는 패스쓰루에서 제외해 이중 집계 방지.
          const gfxIds = new Set(gfx.map((g) => g.pciId).filter(Boolean));
          return [...gfx, ...parsePassthruGpus(p['config.pciPassthruInfo'], p['hardware.pciDevice'], gfxIds)];
        })(),
        hbas: parseHbas(p['config.storageDevice.hostBusAdapter']),
        // 물리 NIC(vCenter 관점) — 특수기능 'NIC 속도/모델 확인'의 vCenter 별도 컬럼용.
        // 모델명은 pciDevice 매칭으로 도출(pnic 자체엔 없음). 다운 포트도 지원속도로 정격 판별.
        nics: parsePnics(p['config.network.pnic'], p['hardware.pciDevice']),
        ...parseTemps(p['runtime.healthSystemRuntime.systemHealthInfo.numericSensorInfo']),
        // 하드웨어 상태 IPMI 센서의 호스트 소비전력(W). vSphere '하드웨어 상태'의 Pwr Consumption과 동일.
        // 성능 카운터(power.power.average)가 없어도 이 값으로 vCenter 전력을 수집한다(아래 collectPower는 폴백).
        ...(() => { const w = parsePowerSensorWatts(p['runtime.healthSystemRuntime.systemHealthInfo.numericSensorInfo']); return w != null ? { powerWatts: w, vcPowerWatts: w } : {}; })(),
        vendor: p['summary.hardware.vendor'] || '',
        model: p['summary.hardware.model'] || '',
        serviceTag: parseServiceTag(p['summary.hardware.otherIdentifyingInfo']),
        vmCount: 0,
      };
      hosts.push(host);
      hostByRef.set(o.ref, host);
    }

    // Real-time host power draw (Watts) via PerformanceManager. Best-effort.
    // 전력·GPU 메트릭은 서로 독립적이므로 병렬로 수집한다 — 고RTT에서 두 블록이 직렬로
    // 합산(최대 2×timeout)되어 폴 주기를 밀어내는 것을 방지. 둘 다 실패해도 수집 전체는 안 막음.
    // IPMI 센서(하드웨어 상태)로 이미 전력을 얻은 호스트가 대부분이면 성능 카운터 조회는 생략(폴백).
    const collectPower = async () => {
      try {
        const need = [...hostByRef].filter(([, h]) => h.vcPowerWatts == null).map(([ref]) => ref);
        if (!need.length) return; // 센서로 모두 수집됨
        const counterId = await c.powerCounterId();
        if (counterId) {
          const powerMap = await c.queryHostPower(counterId, need);
          for (const ref of need) {
            // v2.598 VC2598-08: 표본이 없거나 결측(-1)이면 **미수집(undefined)** 으로 둔다. 예전 `|| 0` 은 값을
            // 못 받은 호스트를 '측정 0W' 로 지어냈다. 받은 0 은 그대로 '수집됨(0W)' 이다.
            if (!powerMap.has(ref)) continue;
            const host = hostByRef.get(ref);
            const w = powerMap.get(ref);
            host.powerWatts = w;
            host.vcPowerWatts = w;
          }
        } else {
          console.warn(`[collect] ${vc.id} 호스트 전력 미수집: IPMI 'Pwr Consumption' 센서도, power.power.average 카운터도 없음(${need.length}대)`);
        }
      } catch (err) {
        console.warn(`[collect] ${vc.id} 전력 수집(폴백) 건너뜀: ${err.message}`);
      }
    };

    // 호스트 GPU 사용률(gpu.utilization.average) — GPU 호스트만, 설정 주기로 throttle.
    // 패스쓰루는 ESXi가 못 보므로 게스트 수집이 보완(store overlay). 실패해도 수집 전체는 안 막음.
    const collectGpu = async () => {
      try {
        const ms = loadMetricsSettings();
        if (ms.gpuUtilEnabled !== false) {
          const intervalMs = Math.max(20, ms.gpuUtilIntervalSec || 60) * 1000;
          const now = Date.now();
          // ESXi가 사용률을 보고하는 vGPU/vSGA 호스트만 대상. 순수 패스쓰루 호스트는
          // ESXi가 사용률을 못 보므로 여기서 0을 찍지 말고(가짜 0% 방지) 게스트 수집
          // overlay에 맡긴다(없으면 '—'). 그래야 패스쓰루 수집 동작 여부가 구분된다.
          const gpuRefs = [...hostByRef]
            .filter(([, h]) => (h.gpus || []).some((g) => g.mode === 'vgpu' || g.mode === 'vsga' || g.vgpuMode))
            .map(([ref]) => ref);
          // v2.689(C-05): 이번 수집의 vGPU/vSGA 호스트만 캐시에 남긴다(퇴역·모드 해제 호스트의 값이 남지 않게).
          pruneGpuUtilCache(vc.id, new Set(gpuRefs));
          const vcCache = () => {
            let m = _gpuUtilCache.get(vc.id);
            if (!m) { m = new Map(); _gpuUtilCache.set(vc.id, m); }
            return m;
          };
          const stale = _gpuForce > 0 ? gpuRefs : gpuRefs.filter((ref) => now - (_gpuUtilCache.get(vc.id)?.get(ref)?.at || 0) >= intervalMs);
          let logLine = null;
          let queryErr = null;
          if (stale.length) {
            try {
              // v2.653: 사용률과 같은 QueryPerf 로 메모리 점유·사용량·온도 카운터도 읽는다(왕복 추가 0). 없는 카운터는 그 값만 빈다.
              const ids = await c.gpuPerfCounterIds();
              const cid = ids.util;
              if (cid || ids.memPct || ids.memUsedKB || ids.tempC) {
                const perf = await c.queryHostGpuPerf(ids, stale);
                const map = new Map([...perf].filter(([, r]) => r.util != null).map(([ref, r]) => [ref, r.util]));
                /*
                 * v2.605(COL2605-03): 값을 받은 호스트만 사용률을 기록한다. 예전에는 '카운터가 있으면 값이 없어도(유휴) 0' 으로
                 *   적었는데, 표본 없음·-1(그 시각 값 없음)·연결 끊김도 전부 '0%(유휴)' 가 됐다 — v2.598 VC2598-08 전력
                 *   '표본 없음 = 미수집' 과 같은 규칙으로 맞춘다. 유휴 vGPU 는 vCenter 가 0 을 **보고할 때** 0 이다.
                 */
                let noSample = 0;
                const m = vcCache();
                for (const ref of stale) {
                  const got = map.has(ref);
                  if (!got) noSample += 1;
                  const r = perf.get(ref) || {};
                  m.set(ref, { pct: got ? map.get(ref) : null, memPct: r.memPct ?? null, memUsedKB: r.memUsedKB ?? null, tempC: r.tempC ?? null, at: now });
                }
                const extra = [ids.memPct ? `메모리% ${[...perf.values()].filter((r) => r.memPct != null).length}` : '메모리% 카운터 없음', ids.tempC ? `온도 ${[...perf.values()].filter((r) => r.tempC != null).length}` : '온도 카운터 없음'].join(' · ');
                logLine = `[collect] ${vc.id} vGPU 사용률 수집: 대상 ${stale.length} · 값 ${map.size}${noSample ? ` · 표본 없음 ${noSample}(미수집 — 0 으로 채우지 않음)` : ''} (gpu.utilization 카운터 ${cid ? 'OK' : '없음'} · ${extra})`;
              } else {
                console.warn(`[collect] ${vc.id} gpu.utilization 카운터 없음 — vGPU 사용률 미수집(NVIDIA vGPU Manager VIB/드라이버 또는 vCenter 카운터 확인)`);
              }
            } catch (err) {
              // v2.689(C-01): 조회가 실패해도 아래 적용(나이 제한)은 돈다 — 예전에는 catch 가 적용을 통째로 건너뛰어
              //   throttle 주기 안의 정상 값까지 빠졌다.
              queryErr = err;
            }
          }
          // 캐시된 사용률을 GPU 보유 호스트에 적용(throttle 주기 사이에도 마지막 값 유지 — 단 최대 나이까지만, C-01).
          const { staleExcluded } = applyGpuUtilCache(vc.id, hostByRef, now, intervalMs);
          const staleNote = staleExcluded
            ? ` · 낡은 캐시 제외 ${staleExcluded}(마지막 값이 ${Math.round(gpuCacheMaxAgeMs(intervalMs) / 60_000)}분보다 오래돼 적용하지 않음)`
            : '';
          if (logLine) console.log(`${logLine}${staleNote}`);
          else if (queryErr) console.warn(`[collect] ${vc.id} GPU 사용률 수집 건너뜀: ${queryErr.message}${staleNote}`);
          else if (staleExcluded) console.warn(`[collect] ${vc.id} vGPU 사용률 수집: 대상 0${staleNote}`);
        } else {
          _gpuUtilCache.delete(vc.id); // 수집을 껐으면 이 vCenter 의 캐시를 버린다(적용도 하지 않는다).
        }
      } catch (err) {
        console.warn(`[collect] ${vc.id} GPU 사용률 수집 건너뜀: ${err.message}`);
      }
    };
    if (config.vcSoapMetrics && c.sc.perfManager && hostByRef.size) {
      await Promise.allSettled([collectPower(), collectGpu()]);
    }

    // v2.697(B10): VM 구성 속성·장치 위생 요약 — 오래된 VM 부터 주기당 상한만큼 다시 읽고(vmcfg/collect.js), 캐시 값을
    // vm.cfg·vm.dev 로 싣는다. 실패는 격리(인벤토리 수집은 성공) — 캐시에 없는 VM 은 키 자체가 없다(= 미수집).
    const vmObjs = objs.filter((x) => x.type === 'VirtualMachine');
    const vmRefs = vmObjs.map((x) => x.ref);
    const osSkip = new Set(vmObjs.filter(vmConfigUnread).map((x) => x.ref));   // 구성이 오지 않은 VM(접근 불가 등) — 제품 정보를 묻지 않고 마지막 값을 둔다(guestDetail.js)
    await runAux('vmcfg', 'VM 구성 속성', VM_CFG_BUDGET_MS, (budgetMs) => refreshVmCfg(c, vc.id, vmRefs, { budgetMs, osSkip }));
    // v2.699(A1·A9·A11·A12): 호스트 구성·보안 — 연결된 호스트만, 오래된 것부터 주기당 상한만큼(hostcfg/collect.js).
    // 캐시 값을 host.hcfg 로 싣는다. 연결이 끊긴 호스트는 갱신하지 않지만 직전 값은 싣는다(판정은 연결 상태를 본다).
    {
      const liveHostRefs = [...hostByRef].filter(([, h]) => h.connectionState !== 'DISCONNECTED').map(([ref]) => ref);
      await runAux('hostcfg', '호스트 구성', HOST_CFG_BUDGET_MS, (budgetMs) => refreshHostCfg(c, vc.id, liveHostRefs, { allRefs: [...hostByRef.keys()], budgetMs, signal }));
      for (const [ref, h] of hostByRef) { const e = hostCfgCacheGet(vc.id, ref); if (e) h.hcfg = e; }
    }
    // v2.706(C2·C3): CPU 경합·디스크 지연 — 켜진 VM(템플릿 제외)·연결된 호스트의 실시간 통계 최근 창(contention/collect.js).
    //   캐시 값을 vm.perfc·host.perfc 로 싣는다. 꺼진 VM·끊긴 호스트의 옛 값은 캐시가 버린다(지금 값처럼 보이지 않게).
    if (c.sc.perfManager) {
      const liveVms = objs.filter((x) => x.type === 'VirtualMachine' && (x.props['runtime.powerState'] || '').toUpperCase().includes('ON') && x.props['summary.config.template'] !== 'true')
        .map((x) => ({ ref: x.ref, numCpu: num(x.props['summary.config.numCpu']) }));
      const liveHosts = [...hostByRef].filter(([, h]) => h.connectionState !== 'DISCONNECTED').map(([ref]) => ref);
      await runAux('contention', 'CPU 경합·디스크 지연', CONTENTION_BUDGET_MS, (budgetMs) => refreshContention(c, vc.id, { vms: liveVms, hostRefs: liveHosts, budgetMs, signal }));
      for (const [ref, h] of hostByRef) { const e = contentionGet(vc.id, 'host', ref); if (e) h.perfc = e; }
    }
    // v2.935(C-①): ESXi 경로별 스토리지 카운터 — FC HBA 가 있는 연결 호스트만, 매시 한 번 최근 창(storpath/collect.js).
    //   경로 이름을 풀 때 hcfg.mp.targets(rt) · hbas 를 쓰므로 hostcfg 뒤에 돈다. 캐시 값을 host.spath 로 싣는다.
    if (c.sc.perfManager) {
      const fcHosts = [...hostByRef].filter(([, h]) => h.connectionState !== 'DISCONNECTED' && hasFcHba(h)).map(([ref, h]) => ({ ref, host: h }));
      await runAux('storpath', 'ESXi 경로 카운터', STORPATH_BUDGET_MS, (budgetMs) => refreshStorPath(c, vc.id, { hosts: fcHosts, budgetMs, signal }));
      for (const [ref, h] of hostByRef) { const e = storPathGet(vc.id, ref); if (e) h.spath = e; }
    }

    const vms = [];
    for (const o of objs.filter((x) => x.type === 'VirtualMachine')) {
      const p = o.props;
      // v3.69(실제 OS 3단계 반증 5회차 E4): moref 가 다른 VM 을 가리키면(재구축 · 재사용) 옛 VM 의 캐시를 붙이지 않는다 — instanceUuid 로 확인(vmcfg/cache.js checkRefUuid).
      const iuRaw = typeof p['config.instanceUuid'] === 'string' ? p['config.instanceUuid'].slice(0, 64) : '';
      const cfgEntry = vmCfgRefUuidOk(vc.id, o.ref, iuRaw) ? vmCfgCacheGet(vc.id, o.ref) : null;
      const host = hostByRef.get(p['runtime.host']);
      if (host) host.vmCount++;
      const numCpu = num(p['summary.config.numCpu']);
      const memMB = num(p['summary.config.memorySizeMB']);
      const hostMhz = hostMeta.get(p['runtime.host'])?.cpuMhzPerCore || 0;
      const vmCpuCapacity = numCpu * hostMhz;
      const powered = (p['runtime.powerState'] || '').toUpperCase().includes('ON');
      const vmConn = (p['runtime.connectionState'] || 'connected').toLowerCase();
      // v2.783(점검 Q1 J-B1): VM 이 connected 가 아니거나 그 호스트가 끊김·응답 없음(store.usageReadable 과 같은 뜻 — 순환 import 를
      //   피하려고 식을 둔다. 이 수집기의 호스트 connectionState 는 notResponding 도 'DISCONNECTED')이면 quickStats 를 믿지 않는다.
      //   호스트를 못 찾은 VM 은 '끊김' 으로 단정하지 않는다 — CPU 는 분모(호스트 MHz)가 0 이라 어차피 null.
      const vmUsageReadable = vmConn === 'connected' && host?.connectionState !== 'DISCONNECTED' && host?.connectionState !== 'NOT_RESPONDING';
      vms.push({
        id: `${vc.id}:${o.ref}`,
        vcenterId: vc.id,
        host: host?.name || '',
        cluster: host?.cluster || '',
        clusterRef: host?.clusterRef ?? null,   // v2.742(VC-05) — 이름이 겹치는 클러스터를 가른다(VM 상세의 클러스터 칸)
        folder: folderPath(p.parent),
        // v2.820: Bareos VMware 플러그인용 정확한 위치(vcenter/vmPlacement.js) — 못 따라가면 null(지어내지 않는다).
        ...vmPlacement(p.parent, folderByRef, dcByRef),
        folderRef: typeof p.parent === 'string' && p.parent ? p.parent : null,   // 서비스 인벤토리: 폴더 ref — 이름을 바꿔도 같은 폴더(vmFolders.js)
        // 8차 보강(반증 B4): 부모 폴더가 없는 VM(vApp 안)은 '위치 없음' 이 확실하다 — 경로를 따라가지 못한 null 과 가른다(서비스 인벤토리 폴더 규칙 판정)
        //   반증 C2: parent 를 읽지 못한 VM(missingSet — 권한 · 속성 오류)은 '위치 없음' 이 아니라 모름이다 — 표지를 싣지 않는다
        //   증분 경로(missingUnknown — missingSet 을 싣지 않는다)도 확실하지 않으니 싣지 않는다(반증 4회차)
        ...(p.parent || o.missingUnknown === true || (Array.isArray(o.missing) && o.missing.some((x) => x?.path === 'parent')) ? {} : { vmParentless: true }),
        resourcePool: poolName.get(p.resourcePool) || '',
        name: p.name,
        instanceUuid: iuRaw,
        powerState: powered ? 'POWERED_ON' : 'POWERED_OFF',
        template: p['summary.config.template'] === 'true',
        guestOS: p['summary.config.guestFullName'] || 'unknown',
        cpuCount: numCpu,
        memMB,
        storageGB: gbOrNull(p['summary.storage.committed']),   // v2.719(B1-09): 못 읽으면 null(0 아님)
        // Thin 추정: uncommitted(여유 가능 공간)이 의미있게 크면 thin 디스크 존재.
        uncommittedGB: gbOrNull(p['summary.storage.uncommitted']),
        thin: num(p['summary.storage.uncommitted']) > 1024 ** 3,
        // v2.783(점검 Q1 J-B1): 구동 VM 은 못 읽으면 null(분포 '미수집'·평균 제외·유휴 후보 제외). 꺼진 VM 의 0 은 그대로
        //   (분포·평균·후보는 POWERED_ON 만 본다 — 꺼진 VM 값의 뜻은 바꾸지 않는다).
        cpuUsagePct: powered ? vmUsagePctOrNull(p['summary.quickStats.overallCpuUsage'], vmCpuCapacity, vmUsageReadable) : 0,
        memUsagePct: powered ? vmUsagePctOrNull(p['summary.quickStats.guestMemoryUsage'], memMB, vmUsageReadable) : 0,
        ...vmIps(p['guest.net'], p['guest.ipAddress']),
        gateways: vmGateways(p['guest.ipStack']),
        dns: vmDns(p['guest.net'], p['guest.ipStack']),   // v2.695: VM 이 쓰는 DNS 서버(IP 와 분리)
        // v3.19.0: 예전 식 `powered ? 'NOT_RUNNING' : 'NOT_RUNNING'` 은 양쪽이 같아 뜻이 없었다 — 값은 그대로 둘(RUNNING/NOT_RUNNING)이다
        //   (inventory/vmToolsDist.js 머리말 · 소비처가 이 두 값을 전제한다). 미설치 · 오래됨은 toolsVersionStatus 가 가른다.
        toolsStatus: p['guest.toolsRunningStatus'] === 'guestToolsRunning' ? 'RUNNING' : 'NOT_RUNNING',
        toolsVersion: p['guest.toolsVersion'] || '',
        toolsVersionStatus: p['guest.toolsVersionStatus2'] || '',
        hwVersion: p['config.version'] || '',
        // connected 외 값(orphaned/inaccessible/invalid/disconnected)은 좀비/방치 리포트 대상.
        connectionState: vmConn,
        notes: (p['config.annotation'] || '').slice(0, 2000),
        tags: [], // vSphere Tags require the tagging REST API; not collected via SOAP
        gpu: null, // 아래에서 GPU 호스트 위 VM만 대상으로 채움
        ...snapshotInfo(p['snapshot'], p['layoutEx.file']),
        ...(cfgEntry?.cfg ? { cfg: cfgEntry.cfg } : {}),
        ...(cfgEntry?.dev ? { dev: cfgEntry.dev } : {}),
        // v3.54(실제 OS 1단계): VMware Tools 보고 실제 설치 OS · 어플라이언스 제품 정보(inventory/guestDetail.js). 캐시에 없으면 키 없음(= 미수집).
        ...(cfgEntry?.os ? { gos: cfgEntry.os } : {}),
        ...((() => { const e = powered ? contentionGet(vc.id, 'vm', o.ref) : null; return e ? { perfc: e } : {}; })()),
      });
    }

    // VM GPU 할당(vGPU/패스쓰루) — 비용을 줄이려 GPU가 있는 호스트 위 VM만 대상으로
    // config.hardware.device를 추가 조회한다(O(전체 VM) 아님). 실패는 격리.
    // v2.771(점검 R6-F3-3): 실패하면 vm.gpu=null 이 'GPU 없음' 과 같은 값이라 GPU VM 수·할당이 그 주기 0 으로 떨어졌다(못 읽은 값=0).
    //   vcenter 에 vmGpuUnknown 표지를 싣고, store 가 직전 스냅샷의 vm.gpu 를 이월한다(store.carryVmGpu — 다른 부가 갱신의 '직전 값 유지' 와 같은 뜻).
    let vmGpuUnknown = false;
    try {
      const gpuHostRefs = new Set([...hostByRef].filter(([, h]) => (h.gpus || []).length).map(([ref]) => ref));
      if (gpuHostRefs.size) {
        const vmByRef = new Map();
        for (const o of objs.filter((x) => x.type === 'VirtualMachine')) {
          if (gpuHostRefs.has(o.props['runtime.host'])) vmByRef.set(o.ref, o);
        }
        if (vmByRef.size) {
          const devObjs = await c.retrieveManyObjectProps('VirtualMachine', [...vmByRef.keys()], ['config.hardware.device']);
          const gpuByVmId = new Map();
          for (const d of devObjs) {
            const g = parseVmGpu(d.props['config.hardware.device']);
            if (g) gpuByVmId.set(`${vc.id}:${d.ref}`, g);
          }
          for (const vm of vms) { const g = gpuByVmId.get(vm.id); if (g) vm.gpu = g; }
        }
      }
    } catch (err) {
      vmGpuUnknown = true;
      console.warn(`[collect] ${vc.id} VM GPU 조회 건너뜀: ${err.message}(직전 값 유지 — GPU 없음으로 치지 않음)`);
    }

    const datastores = objs.filter((x) => x.type === 'Datastore').map((o) => {
      const p = o.props;
      return {
        id: `${vc.id}:${o.ref}`,
        vcenterId: vc.id,
        name: p.name,
        type: p['summary.type'],
        ...soapDatastoreSpace(p),   // 91회차 ⓒ: capacityGB · freeGB · usedGB · usagePct(못 읽은 용량은 null)
        accessible: p['summary.accessible'] !== 'false',
        ...parseDatastoreStorage(p['info'], p['summary.type']),
        // v2.700(A17): VMFS 주 버전 — 이미 받는 info 에서(왕복 0). VMFS 가 아니면 키가 없다.
        ...(() => { const v = /<majorVersion>(\d+)<\/majorVersion>/.exec(p['info'] || '')?.[1]; return v ? { vmfsMajor: Number(v) } : {}; })(),
        // v2.706(C3): 데이터스토어 UUID(url 의 volumes/<uuid>) — 호스트 datastore.* 지연 카운터의 인스턴스와 맞춘다(왕복 0).
        ...(() => { const u = dsUuidOf(p['info']); return u ? { dsUuid: u } : {}; })(),
      };
    });
    // v2.700(A17): 데이터스토어 운영 속성 — 오래된 DS 부터 상한만큼(dscfg/collect.js), 캐시 값을 ds.dcfg 로.
    {
      const dsRefs = objs.filter((x) => x.type === 'Datastore').map((x) => x.ref);
      await runAux('dscfg', '데이터스토어 운영 속성', DS_CFG_BUDGET_MS, (budgetMs) => refreshDsCfg(c, vc.id, dsRefs, { budgetMs }));
      const byId = new Map(datastores.map((d) => [d.id, d]));
      for (const ref of dsRefs) { const e = getDsCfg(vc.id, ref); const d = byId.get(`${vc.id}:${ref}`); if (e && d) d.dcfg = e; }
    }

    const networks = objs.filter((x) => x.type === 'Network' || x.type === 'DistributedVirtualPortgroup').map((o) => ({
      id: `${vc.id}:${o.ref}`,
      vcenterId: vc.id,
      name: o.props.name,
      type: o.type === 'DistributedVirtualPortgroup' ? 'DISTRIBUTED_PORTGROUP' : 'STANDARD_PORTGROUP',
      // v2.598 VC2598-04: 예전 값은 지어낸 것이었다 — hostCount 는 **vCenter 전체 호스트 수**, vmCount 는 항상 0.
      // 이 수집은 네트워크의 host·vm 속성을 조회하지 않는다(포트그룹마다 호스트·VM 참조 배열이라 매 주기 응답이
      // 커진다 — 측정 전에는 넣지 않는다). 모르는 값은 null(화면 '—')이다.
      hostCount: null,
      vmCount: null,
    }));

    // Build host/datastore-derived alarms (high usage / connection issues).
    const alarms = [];
    // id는 (vCenter, 대상, 알람 종류)로 안정적이어야 한다 — 배열 인덱스를 넣으면 앞의 알람 하나가
    // 생기고 사라질 때마다 뒤쪽 id가 전부 밀려, 알림 엔진의 firing 추적 키가 바뀌며 60분 쿨다운이
    // 무력화되고(즉시 재발송) 가짜 '해소' 이력이 쌓인다.
    const collectedAt = Date.now();
    const mkAlarm = (entity, entityType, severity, message, kind) => alarms.push({
      id: `${vc.id}:${entityType}:${entity}:${kind}`, vcenterId: vc.id, entity, entityType,
      severity, message, time: new Date(collectedAt).toISOString(), acknowledged: false,
    });
    for (const h of hosts) {
      if (h.connectionState === 'DISCONNECTED') mkAlarm(h.name, 'host', 'critical', 'Host disconnected from vCenter', 'disconnected');
      else if (h.connectionState === 'MAINTENANCE') mkAlarm(h.name, 'host', 'info', 'Host in maintenance mode', 'maintenance');
      else if (h.cpuUsagePct > 90) mkAlarm(h.name, 'host', 'warning', `High CPU usage (${h.cpuUsagePct}%)`, 'high-cpu');
      else if (h.memUsagePct > 92) mkAlarm(h.name, 'host', 'warning', `High memory usage (${h.memUsagePct}%)`, 'high-mem');
    }
    for (const d of datastores) {
      // v2.598 VC2598-07: 접근 불가 DS 는 사용률 대신 그 사실을 알린다(사용률은 못 읽었다 — null).
      if (!d.accessible) { mkAlarm(d.name, 'datastore', 'warning', 'Datastore inaccessible (usage unknown)', 'inaccessible'); continue; }
      if (d.usagePct > 90) mkAlarm(d.name, 'datastore', d.usagePct > 95 ? 'critical' : 'warning', `Datastore usage at ${d.usagePct}%`, 'high-usage');
    }
    stampAlarmFirstSeen(vc.id, alarms, collectedAt);

    // Installed solutions / plug-ins + licenses (best-effort) — 병렬로 조회해 고RTT에서 두 호출이
    // 직렬로 합산(최대 2×timeout)되어 다음 폴 주기를 밀어내는 것을 방지.
    // v2.701(A6): 클러스터 HA·DRS·규칙·EVC — 오래된 클러스터부터 상한만큼(clustercfg/collect.js). 캐시에 없는 클러스터는 배열에 없다(= 미수집).
    const clusterRefs = objs.filter((x) => x.type === 'ClusterComputeResource').map((x) => x.ref);
    await runAux('clustercfg', '클러스터 HA·DRS', CLUSTER_CFG_BUDGET_MS, (budgetMs) => refreshClusterCfg(c, vc.id, clusterRefs, { budgetMs }));
    const clusterCfg = clusterRefs.map((r) => getClusterCfg(vc.id, r)).filter(Boolean);
    // v2.703(A15): 태그·사용자 지정 속성 — tagRefreshMs 마다 한 번(그 사이에는 캐시). 실패는 tagInv 의 오류로만 남는다.
    //   v2.719(S1-01): 건너뛰면(데드라인 부족) 캐시 값을 그대로 싣는다.
    let tagInv = await runAux('tags', '태그', TAG_BUDGET_MS, (budgetMs) => refreshTagInv(c, vc, objs.filter((x) => x.type === 'VirtualMachine').map((x) => x.ref), { signal, budgetMs }));
    if (!tagInv || tagInv.skipped) tagInv = getTagInv(vc.id);
    // v2.898: vCenter 알람 · 최근 작업 · 권한 목록(읽기 전용 · 종류별 주기). 결과는 vcinfo 캐시에만 두고 vCenter 객체에 싣지 않는다
    //   (/vcenters 가 객체를 통째로 내보낸다 — 권한 목록이 새면 안 된다). 엣지 push 는 inventoryPush 가 캐시에서 따로 붙인다.
    await runAux('vcinfo', 'vCenter 알람·작업·권한', VCINFO_BUDGET_MS, (budgetMs) => refreshVcInfo(c, vc, { signal, budgetMs,
      poolRefs: objs.filter((x) => x.type === 'ResourcePool').map((x) => x.ref),   // v2.901: 리소스 풀 설정(6시간마다)
      dvpgRefs: objs.filter((x) => x.type === 'DistributedVirtualPortgroup').map((x) => x.ref) }));   // v2.906: 분산 포트그룹 팀 구성(6시간마다)
    // v2.898 ④: Linked Mode 구성원 · 어플라이언스 업데이트 · vLCM 이미지 준수(REST GET — 6시간마다 · 때가 아니면 세션도 열지 않는다).
    await runAux('vcrest', 'Linked Mode·업데이트·vLCM', VCREST_BUDGET_MS, (budgetMs) => refreshVcRest(vc,
      objs.filter((x) => x.type === 'ClusterComputeResource').map((x) => ({ ref: x.ref, name: typeof x.props?.name === 'string' ? x.props.name : null })), { signal, budgetMs }));

    const [solRes, licRes] = await Promise.allSettled([c.retrieveExtensions(), c.retrieveLicenses()]);
    // v2.742(감사 VC-06): 조회 실패를 빈 배열로 싣지 않는다 — [] 는 '보고 0개(라이선스·확장 없음)' 와 구분되지 않아 권한 부족
    //   (NoPermission) vCenter 가 매 주기 '라이선스 없음' 으로 보였다. 실패면 null(모름) + 사유(licensesError·solutionsError, 200자)를
    //   싣고, 소비처(/tools/licenses·license-expiry·solutions·코어 라이선스)는 '확인 불가' 로 말한다(판정은 corelicense/analyze.js vcListUnread).
    const listErr = (r) => capStr(String(r?.reason?.message || r?.reason || '조회 실패'), 200);
    const solutions = solRes.status === 'fulfilled' ? solRes.value.slice(0, 300) : null;
    const licenses = licRes.status === 'fulfilled' ? licRes.value.slice(0, 200) : null;
    const listErrors = {
      ...(solRes.status === 'fulfilled' ? {} : { solutionsError: listErr(solRes) }),
      ...(licRes.status === 'fulfilled' ? {} : { licensesError: listErr(licRes) }),
    };

    return {
      vcenter: {
        id: vc.id, name: vc.name, location: vc.location,
        status: 'connected', version: c.sc.version || vc.version || 'unknown',
        build: c.sc.build || '', fullName: c.sc.fullName || '', instanceUuid: c.sc.instanceUuid || '',
        solutions, licenses, clusterCfg, tagInv, invFetch,
        vmFolders: buildVmFolders(objs),   // 서비스 인벤토리: VM 폴더 목록(빈 폴더 포함 · 못 찾으면 null)
        ...listErrors,   // v2.742(VC-06): 라이선스·확장 조회 실패 사유(성공이면 키가 없다)
        ...(auxSkipped.length ? { auxSkipped } : {}),   // v2.719(S1-01): 데드라인이 모자라 건너뛴 부가 갱신
        ...(vmGpuUnknown ? { vmGpuUnknown: true } : {}),   // v2.771(R6-F3-3): VM GPU 장치 조회 실패 — vm.gpu=null 은 '없음' 이 아니다
      },
      hosts, vms, datastores, networks, alarms,
    };
  } finally {
    await c.logout();
  }
}

/**
 * On-demand: read the real VM Folders and Resource Pools from one vCenter, for
 * the VM provisioning placement pickers. Best-effort; throws on login failure.
 * Returns { folders:[path...], resourcePools:[name...] }.
 */
export async function collectFoldersAndPools(vc) {
  const c = new VimSoapClient(vc);
  await c.login();
  try {
    const view = await c.createContainerView(['Folder', 'ResourcePool']);
    const objs = await c.retrieveProperties(view, [
      { type: 'Folder', paths: ['name', 'parent', 'childType'] },
      { type: 'ResourcePool', paths: ['name', 'parent'] },
    ]);
    const folderByRef = new Map();
    for (const o of objs) if (o.type === 'Folder') folderByRef.set(o.ref, { name: o.props.name, parent: o.props.parent, childType: o.props.childType || '' });
    const path = (ref) => {
      const parts = []; let cur = ref, guard = 0;
      while (cur && folderByRef.has(cur) && guard++ < 32) {
        const f = folderByRef.get(cur);
        if (f.name && f.name !== 'vm' && f.name !== 'Datacenters') parts.unshift(f.name);
        cur = f.parent;
      }
      return parts.length ? parts.join('/') : 'vm';
    };
    // Only folders that can hold VMs (childType includes VirtualMachine).
    const folders = [...new Set(
      [...folderByRef.entries()]
        .filter(([, f]) => /VirtualMachine/.test(f.childType))
        .map(([ref]) => path(ref)),
    )].filter(Boolean).sort();
    const resourcePools = [...new Set(
      objs.filter((o) => o.type === 'ResourcePool').map((o) => o.props.name).filter(Boolean),
    )].sort();
    return { folders: folders.length ? folders : ['vm'], resourcePools: resourcePools.length ? resourcePools : ['Resources'] };
  } finally {
    await c.logout();
  }
}


/**
 * v2.653: QueryPerf 응답에서 호스트별 GPU 카운터를 읽는다(순수 — 테스트가 고정). keyOf: counterId 문자열 → 'util'|'memPct'|'memUsedKB'|'tempC'.
 *   각 시계열 `<id><counterId>N</counterId><instance>…</instance></id>` 뒤의 `<value>` 들 중 마지막 표본을 쓴다.
 *   빈 인스턴스("")는 호스트 합계라 GPU 인스턴스가 있으면 뺀다(이중 계산 방지).
 */
export function parseHostGpuPerf(xml, keyOf) {
  const out = new Map();
  // 89회차 F2: returnval 경계는 선형(returnvalBodies — 같은 결과).
  for (const blk of returnvalBodies(String(xml || ''))) {
    const ent = /<entity type="HostSystem">([^<]+)<\/entity>/.exec(blk)?.[1];
    if (!ent) continue;
    const series = {};
    for (const sm of blk.matchAll(/<id><counterId>(\d+)<\/counterId>(?:<instance>([^<]*)<\/instance>|<instance\/>)?<\/id>((?:<value>-?\d+<\/value>)+)/g)) {
      const key = keyOf.get(sm[1]);
      if (!key) continue;
      const vals = [...sm[3].matchAll(/<value>(-?\d+)<\/value>/g)].map((x) => Number(x[1]));
      const v = vals[vals.length - 1];
      if (!Number.isFinite(v) || v < 0) continue;
      (series[key] || (series[key] = [])).push({ inst: sm[2] || '', v });
    }
    const pick = (arr) => { const g = arr.filter((x) => x.inst !== ''); return g.length ? g : arr; };
    const rec = {};
    if (series.util) { const a = pick(series.util); rec.util = Math.max(0, Math.min(100, Math.round(a.reduce((s, x) => s + x.v, 0) / a.length / 100))); }
    if (series.memPct) { const a = pick(series.memPct); rec.memPct = Math.max(0, Math.min(100, Math.round(a.reduce((s, x) => s + x.v, 0) / a.length / 100))); }
    if (series.memUsedKB) { const a = pick(series.memUsedKB); rec.memUsedKB = a.reduce((s, x) => s + x.v, 0); }
    if (series.tempC) { const a = pick(series.tempC); const t = Math.max(...a.map((x) => x.v)); if (t > 0 && t < 150) rec.tempC = t; }
    if (Object.keys(rec).length) out.set(ent, rec);
  }
  return out;
}

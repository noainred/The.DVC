import { envPositive, ENV_INT_MAX } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { Agent } from 'undici';
import { constants as cryptoConstants } from 'node:crypto';
import { config } from '../config.js';
import { withSsrfLookup } from '../util/ssrfLookup.js';
import { deviceTlsConnect } from '../security/tlsTrust.js'; // 2026-10-09 S-02: CA 체인 또는 승인 지문 — 자격증명 전에 판정
import { authAddr, createAuthGuard } from '../util/authGuard.js';
import { effectiveRequestTimeoutMs } from './soapParse.js'; // v2.598 T2598-03 — 옛 저장값의 시한 상한(2^31ms 이상이면 1ms 로 abort)
import { numOrNull } from '../util/numOrNull.js'; // v2.733(C2-06): REST 폴백 용량 결측은 null

/**
 * vCenter 주기 수집의 **인증 실패 정지** 저장소(v2.590 — 감사 F1, 계정 잠금 경로).
 *
 * 왜 여기인가: 이 파일이 수집 진입점(`collectFromVCenter`)을 갖고 있고, 같은 계정으로 로그인하는
 * 다른 주기 수집기(vCenter 이벤트 로그·GPU 게스트 수집)가 **같은 정지 기록**을 봐야 한다 —
 * 수집기마다 따로 두면 store 가 멈춰도 로그 폴러가 같은 계정으로 계속 로그인해 **잠금은 그대로**다.
 * 코어는 `util/authGuard.js` 하나다(v2.535 — 20줄을 복사하지 않는다). 파일은 도구마다 다르다.
 *
 * ⚠ 멈추는 것은 **자격증명 거부뿐**이다 — SOAP `InvalidLogin` · REST `POST /api/session` 401.
 *   타임아웃·연결 실패·5xx 로 멈추면 일시 장애가 수집을 영구 정지시킨다(authGuard 규칙 4).
 * ⚠ 수동 실행(연결 테스트·'지금 수집')은 막지 않는다 — 막는 것은 **주기 수집뿐**이다(규칙 3).
 */
export const vcAuthGuard = createAuthGuard({ file: 'vcenter-auth-stops.json', placeOf: (vc) => authAddr(vc.host) });
import { NO_REDIRECT, refuseRedirect } from '../util/noRedirect.js';

/**
 * 오류가 vCenter **자격증명 거부**인가(출처에서 못 박은 플래그만 본다 — 문구 추측 금지).
 * `#call`(SOAP)과 `#request`(REST)가 `authFailed=true` 를 붙인다.
 */
export function isVcAuthError(err) {
  // v2.591: 게스트 계정 거부(InvalidGuestLogin — gpu/guestops.js 가 `authFailed`+`guestAuth` 로 표시)는
  //   **vCenter 계정 문제가 아니다**. 게스트 오류가 이 판정에 흘러들면 멀쩡한 vCenter 계정의 주기 수집이 멈춘다.
  return !!(err && err.authFailed === true && err.guestAuth !== true);
}

/** 수집 1회용 신호 — 건별 시한과 외부(데드라인) 신호를 함께 건다(v2.590 — 감사 F7, v2.417 규약). */
export function vcRequestSignal(timeoutMs, external) {
  const t = AbortSignal.timeout(timeoutMs);
  return external ? AbortSignal.any([t, external]) : t;
}

/**
 * Thin client for the vSphere Automation REST API (vCenter 7.0+ / 8.0).
 *
 * Endpoints used (all under /api after authentication):
 *   POST /api/session                 -> session token
 *   GET  /api/vcenter/host            -> hosts
 *   GET  /api/vcenter/cluster         -> clusters
 *   GET  /api/vcenter/vm              -> virtual machines
 *   GET  /api/vcenter/datastore       -> datastores
 *   GET  /api/vcenter/network         -> networks
 *
 * Many private vCenters use self-signed certs. 2026-10-09 S-02: 기본(VC_TLS_REJECT_UNAUTHORIZED 미설정)은
 * CA 체인(시스템 루트 + 사설 CA 번들) 또는 관리자가 승인한 인증서 지문(security/peerTrust.js)만 받는다.
 * true = CA 체인만 · false = 명시적 예외(예전처럼 어떤 인증서든) — security/tlsTrust.js 머리말.
 */

// vCenter/게스트 파일전송 전용 로컬 디스패처(감사 C1/C3 수정) — 과거에는 setGlobalDispatcher로
// 프로세스 '전역' fetch의 TLS 검증을 껐고(legacy TLS/SECLEVEL=0 포함), 그 결과 업그레이드 번들·
// NSX·게스트 전송 등 관련 없는 모든 fetch가 MITM에 노출됐다. 이제 전역 디스패처는 Node 기본
// (인증서 검증 ON)을 유지하고, 자체서명/구형 TLS가 실제로 필요한 vCenter 계열 fetch에만
// dispatcher 옵션으로 이 permissive Agent를 명시 주입한다(soapClient/guestops/nsx도 동일 패턴).
// 구형 어플라이언스는 legacy TLS/재협상을 요구하므로 검증 off일 때 SECLEVEL을 낮춘다(기존 동작 유지).
// v2.537: DNS 리바인딩(TOCTOU) 차단 — util/ssrfLookup.js 머리말. v2.506 배선(11곳)에서 빠져 있던 dispatcher.
// soapClient.js 도 이 vcDispatcher 를 쓰므로 여기 한 곳이 vCenter SOAP·REST 접속 전부를 덮는다
// (게스트 파일 전송 gpu/guestops.js·VM 복제 vmclone/vsphere.js 의 ESXi 호스트 URL 도 이 dispatcher 다).
// 2026-10-09 S-02: 인증서 판정은 deviceTlsConnect 가 핸드셰이크 직후·요청 전에 한다(검증 off 일 때만 쓰던 구형 TLS 호환
// 옵션은 'strict'(=true) 가 아니면 그대로 둔다 — 상대 확인은 지문·체인 판정이 하고, 구형 어플라이언스 협상은 깨지 않는다).
const vcStrict = config.vcTlsVerifyMode === 'strict';
const vcConnectOpts = withSsrfLookup(vcStrict
  ? { timeout: 15_000 }
  : {
    minVersion: config.vcTlsMinVersion,           // default TLSv1
    ciphers: config.vcTlsCiphers,                 // default DEFAULT@SECLEVEL=0
    secureOptions:
      cryptoConstants.SSL_OP_LEGACY_SERVER_CONNECT |
      cryptoConstants.SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION,
    timeout: 15_000,
  });
// vCenter를 HAProxy로 중계하는 환경에서는 reload/방화벽 idle로 keep-alive 연결이 끊겨
// 죽은 소켓을 재사용하면 응답을 기다리다 타임아웃('operation was aborted due to timeout')한다.
// 유휴 소켓을 짧게 회수해 매 폴링마다 새 연결로 재접속하도록 한다(폴링 간격 << keepAlive면 영향 없음).
export const vcDispatcher = new Agent({
  connect: deviceTlsConnect({ subsystem: 'vcenter', envKey: 'VC_TLS_REJECT_UNAUTHORIZED', envRaw: process.env.VC_TLS_REJECT_UNAUTHORIZED, mode: config.vcTlsVerifyMode, tls: vcConnectOpts }),
  connectTimeout: 15_000,
  keepAliveTimeout: envPositive(process.env.VC_KEEPALIVE_MS, 4_000, { max: ENV_INT_MAX }),
  keepAliveMaxTimeout: 10_000,
  pipelining: 1,
});

export class VCenterClient {
  /**
   * @param {object} vc
   * @param {{signal?: AbortSignal}} [opts] signal — 수집 데드라인(v2.590). 만료되면 진행 중인 요청을 실제로 끊는다.
   */
  constructor(vc, { signal = null } = {}) {
    this.vc = vc;
    this.baseUrl = vc.host.replace(/\/+$/, '');
    this.session = null;
    this.signal = signal || null;
  }

  async #request(pathname, { method = 'GET', headers = {}, body, ignoreExternal = false } = {}) {
    const url = `${this.baseUrl}${pathname}`;
    const res = await fetch(url, {
      method,
      redirect: NO_REDIRECT, // v2.620 SEC2620-01: 세션 헤더를 3xx 로 다른 곳에 보내지 않는다
      headers: {
        'Content-Type': 'application/json',
        ...(this.session ? { 'vmware-api-session-id': this.session } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      dispatcher: vcDispatcher, // vCenter 전용 TLS 정책(전역 오염 금지 — 감사 C1/C3)
      // per-vCenter 타임아웃 존중(고RTT 사이트가 15초에 abort되지 않게) — SOAP 경로와 동일 규칙.
      // v2.590: 수집 데드라인 신호도 함께 건다(결과만 포기하지 않고 요청을 실제로 끊는다 — v2.417).
      signal: vcRequestSignal(effectiveRequestTimeoutMs(this.vc?.timeoutMs, 15_000), ignoreExternal ? null : this.signal),
    });
    refuseRedirect(res, 'vCenter REST');
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`${method} ${pathname} -> ${res.status} ${res.statusText} ${text.slice(0, 200)}`);
      err.status = res.status; // v2.590: 판정은 호출부가 한다(login 의 401 만 자격증명 거부 — 아래 login())
      throw err;
    }
    const ct = res.headers.get('content-type') || '';
    return ct.includes('application/json') ? res.json() : res.text();
  }

  async login() {
    const auth = Buffer.from(`${this.vc.username}:${this.vc.password}`).toString('base64');
    let data;
    try {
      data = await this.#request('/api/session', {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}` },
      });
    } catch (err) {
      // v2.590(감사 F1): **세션 생성의 401 만** 자격증명 거부다. 로그인 뒤 목록 조회의 401(세션 만료 등)이나
      // 403(로그인은 됐고 권한이 없다)은 잠금 경로가 아니라서 주기 수집을 멈추지 않는다(authGuard 규칙 4).
      if (err?.status === 401) err.authFailed = true;
      throw err;
    }
    // The API returns the session id either as a bare string or wrapped.
    this.session = typeof data === 'string' ? data.replace(/"/g, '') : data?.value || data;
    return this.session;
  }

  async logout() {
    if (!this.session) return;
    try {
      // 데드라인이 지난 뒤에도 세션은 정리한다(외부 신호 무시 · 건별 시한만) — 남기면 vCenter 세션 수를 먹는다.
      await this.#request('/api/session', { method: 'DELETE', ignoreExternal: true });
    } catch {
      /* best effort */
    }
    this.session = null;
  }

  listHosts() {
    return this.#request('/api/vcenter/host');
  }
  listClusters() {
    return this.#request('/api/vcenter/cluster');
  }
  listVms() {
    return this.#request('/api/vcenter/vm');
  }
  listDatastores() {
    return this.#request('/api/vcenter/datastore');
  }
  listNetworks() {
    return this.#request('/api/vcenter/network');
  }

  // v2.703(A15): vSphere 태그(vAPI). 7.0U2+ 의 /api 경로 — 옛 /rest 는 쓰지 않는다(없으면 404 로 '지원 안 함').
  listTagCategories() { return this.#request('/api/cis/tagging/category'); }
  getTagCategory(id) { return this.#request(`/api/cis/tagging/category/${encodeURIComponent(id)}`); }
  listTags() { return this.#request('/api/cis/tagging/tag'); }
  getTag(id) { return this.#request(`/api/cis/tagging/tag/${encodeURIComponent(id)}`); }
  listAttachedObjectsOnTags(tagIds) {
    return this.#request('/api/cis/tagging/tag-association?action=list-attached-objects-on-tags', { method: 'POST', body: { tag_ids: tagIds } });
  }

  // v2.898: Linked Mode 구성원 · 어플라이언스 업데이트 · vLCM 이미지 준수 — 전부 GET(읽기 전용). 스캔 · 업데이트 확인을 새로 일으키는 호출은 두지 않는다
  //   (pending 은 source_type=LAST_CHECK — 마지막 확인 결과만, 준수는 마지막 스캔 결과만). 필요 권한 · 응답 필드는 docs/design/vcenter-tabs/README.md §12.
  topologyNodes() { return this.#request('/api/vcenter/topology/nodes'); }
  topologyNode(node) { return this.#request(`/api/vcenter/topology/nodes/${encodeURIComponent(node)}`); }
  topologyReplication() { return this.#request('/api/vcenter/topology/replication-status'); }
  applianceUpdate() { return this.#request('/api/appliance/update'); }
  applianceUpdatePending() { return this.#request('/api/appliance/update/pending?source_type=LAST_CHECK'); }
  vlcmEnablement(cluster) { return this.#request(`/api/esx/settings/clusters/${encodeURIComponent(cluster)}/enablement/software`); }
  vlcmCompliance(cluster) { return this.#request(`/api/esx/settings/clusters/${encodeURIComponent(cluster)}/software/compliance`); }

  /** Detailed per-VM metrics (CPU/mem) — best-effort, may not be enabled. */
  getVm(vmId) {
    return this.#request(`/api/vcenter/vm/${vmId}`);
  }
}

/**
 * Collect a normalized snapshot from one real vCenter.
 *
 * Prefers the vim25 SOAP API (real CPU/memory/usage metrics); falls back to the
 * REST list endpoints (limited: no host CPU/mem usage) if SOAP is unavailable.
 * Returns the same shape the mock generator produces.
 */
// SOAP 실패를 'REST 로 폴백할 능력 부재(SOAP 미지원 vCenter)'와 '일시 오류(타임아웃·연결 끊김·
// 서버 5xx)'로 구분한다(v2.287, 확정 버그 #10). 일시 오류인데도 REST 로 폴백하면, REST 스냅샷은
// 호스트 CPU/메모리/전력/온도·VM IP/Tools/스냅샷·파생 알람이 전부 비어 있어(그리고 status:
// 'connected') 그 저품질 스냅샷이 직전 정상 SOAP 스냅샷을 ok:true 로 교체 → IPAM 대량 재기록·
// 알람 해소→재발송·용량 총합 급감이 조용히 일어난다. 일시 오류는 던져서 store 가 lastGood 을
// 유지하게 하고(#2), 능력 부재로 보이는 오류일 때만 REST 로 폴백한다.
function isTransientSoapError(err) {
  const m = `${err?.name || ''} ${err?.cause?.code || ''} ${err?.code || ''} ${err?.message || ''}`;
  return /Abort|Timeout|timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|socket hang up|network|fetch failed|EPIPE|502|503|504/i.test(m);
}

/**
 * v2.771(점검 R6-F3-1): '능력 부재' 로 볼 수 있는 vim fault 타입. 이것 말고 **vim fault 가 붙은** 오류(soapClient #call 이
 * `err.fault` 에 상세 타입을 싣는다 — SystemError·NotAuthenticated·RequestCanceled·NoPermission 등)는 SOAP 가 **살아서 답한**
 * 것이라 능력 부재가 아니다. 예전에는 위 정규식에 안 걸린다는 이유만으로 REST 로 폴백해, vpxd 일시 오류(HTTP 500 SystemError)
 * 한 번에 직전 정상 SOAP 스냅샷이 ok:true REST 저품질 스냅샷(VM IP 없음·호스트 용량 null·경보 미조회)으로 바뀌었다
 * (IP 원장 재기록 플랩 — v2.287 #10 이 막으려던 상태). fault 없는 응답(비 vim 서버의 404·405, 응답 형식·파싱 실패,
 * RetrieveServiceContent 실패)은 예전처럼 폴백한다.
 * 대가: vim fault 를 **계속** 내는 vCenter(예: 권한 부족으로 매번 NoPermission)는 이제 REST 데이터 대신 연결 실패(lastGood 이월,
 * 보존 창이 지나면 unreachable)로 보인다 — 오류 문구에 fault 가 그대로 남아 원인은 화면에서 보인다.
 */
const SOAP_CAPABILITY_FAULTS = new Set(['MethodNotFound', 'NotSupported', 'NotImplemented']);
export function soapFallbackAllowed(err) {
  const fault = typeof err?.fault === 'string' ? err.fault : '';
  if (fault) return SOAP_CAPABILITY_FAULTS.has(fault);
  return !isTransientSoapError(err);
}

/**
 * @param {object} vc
 * @param {{signal?: AbortSignal}} [opts] signal — 데드라인(v2.590). 만료되면 SOAP·REST 요청을 **실제로 끊는다**.
 */
export async function collectFromVCenter(vc, { signal = null } = {}) {
  if (config.vcSoapMetrics) {
    try {
      const { collectFromVCenterSoap } = await import('./soapClient.js');
      return await collectFromVCenterSoap(vc, { signal });
    } catch (err) {
      // v2.590(감사 F1): **자격증명 거부는 REST 로 폴백하지 않는다.** 예전에는 SOAP `InvalidLogin` 이
      // '일시 오류' 가 아니라서 '능력 부재' 로 분류돼 REST 로 **한 번 더 로그인**했다(주기당 실패 2회 —
      // 30초 주기면 1분에 4회). 같은 계정이라 결과는 같고 잠금만 앞당긴다. 화면에 남는 오류도 REST 의
      // `POST /api/session -> 401` 이라 진짜 원인(SOAP InvalidLogin)을 가렸다.
      if (isVcAuthError(err)) throw err;
      // 데드라인으로 끊긴 것은 폴백하지 않는다(REST 가 같은 신호로 즉시 끊긴다 — 헛 로그인만 남는다).
      if (signal?.aborted) throw err;
      if (!soapFallbackAllowed(err)) {
        // 일시 오류·능력 부재가 아닌 vim fault(v2.771 R6-F3-1) → 폴백 금지. 던지면 store 가 실패로 처리하되 마지막 정상 스냅샷을 유지한다.
        throw err;
      }
      // 능력 부재로 추정(SOAP 응답 형식 오류·미지원 등) → REST 목록 API 로 폴백(저품질이지만
      // SOAP 자체가 안 되는 환경에서는 그거라도 있는 게 낫다).
      console.warn(`[collect] SOAP metrics failed for ${vc.id} (${err.message}); falling back to REST list API`);
    }
  }
  return collectFromVCenterRest(vc, { signal });
}

async function collectFromVCenterRest(vc, { signal = null } = {}) {
  const client = new VCenterClient(vc, { signal });
  await client.login();
  try {
    // 핵심 목록(호스트/VM/데이터스토어)의 실패를 빈 배열로 삼키면 vCenter가 'connected'인데
    // VM 0대인 스냅샷이 정상처럼 유통돼 인벤토리/IPAM/집계가 오염된다(REST 목록은 무필터
    // 4000 VM 상한 초과 시에도 오류를 던짐). 핵심 목록 실패는 이 vCenter의 수집 실패로 던져
    // 상위(store)가 마지막 정상 캐시를 유지하게 한다. 부가 목록(네트워크/클러스터)만 관용.
    const [hosts, vms, datastores, networks, clusters] = await Promise.all([
      client.listHosts(),
      client.listVms(),
      client.listDatastores(),
      client.listNetworks().catch(() => []),
      client.listClusters().catch(() => []),
    ]);

    // v2.606 COL2606-05: REST 목록(Summary)에는 호스트의 cluster·VM 의 host·경보가 **없다**. 예전에는 그 빈자리를
    //   'standalone'·vmCount 0·경보 0 이라는 **확정값**으로 채워 '클러스터 없음 · 호스트당 VM 0 · 경보 0' 이 정상
    //   수집처럼 보였다. 모르는 것은 null 로 두고, 스냅샷 vcenter 에 저품질 폴백 표지(collectSource·restUnknown)를 싣는다.
    //   ⚠ 표지 이름을 collectMode 로 쓰지 말 것 — 등록부의 direct|site 필드와 이름이 겹친다.
    const clusterName = (ref) => (ref ? (clusters.find((c) => c.cluster === ref)?.name || ref) : null);
    const vmHostKnown = vms.some((m) => m.host);
    const vmCountByHost = vms.reduce((acc, m) => {
      if (m.host) acc[m.host] = (acc[m.host] || 0) + 1;
      return acc;
    }, {});
    const restUnknown = [];
    if (hosts.some((h) => !h.cluster)) restUnknown.push('cluster');
    if (!vmHostKnown) restUnknown.push('vmPlacement');
    // v2.733(점검 3회차 C2-06): REST 호스트 목록(Summary)에는 하드웨어 요약이 없다 — 코어·CPU 총량·메모리 총량을 **모른다**.
    //   예전에는 필드가 없어 소비처의 `|| 0` 이 0 으로 더해 그 법인 코어 0 · vCPU:코어 0 · 오버커밋 0% 가 됐다. null 로 두고 표지를 싣는다
    //   (용량 합계는 store.hostCapacityKnown 이 참인 호스트만 — 소비처가 capacityUnknown 으로 센다).
    if (hosts.length) restUnknown.push('hostCapacity');
    // 데이터스토어 용량(capacity)은 접근 불가 DS 등에서 빠질 수 있다 — 그때 capacityGB 는 0 이 아니라 null 이다(아래).
    if (datastores.some((d) => numOrNull(d.capacity) == null)) restUnknown.push('dsCapacity');
    restUnknown.push('alarms');

    return {
      vcenter: {
        id: vc.id,
        name: vc.name,
        location: vc.location,
        status: 'connected',
        version: vc.version || 'unknown',
        collectSource: 'rest',            // SOAP 대신 REST 목록 API 로 받은 저품질 스냅샷
        restUnknown,                      // 이 수집에서 모르는 필드(화면이 '미수집' 으로 말한다)
        alarmsUnknown: true,              // 경보는 조회하지 않았다 — alarms:[] 는 '경보 0건' 이 아니다
      },
      hosts: hosts.map((h) => ({
        id: `${vc.id}:${h.host}`,
        vcenterId: vc.id,
        name: h.name,
        cluster: clusterName(h.cluster),
        connectionState: (h.connection_state || '').toUpperCase() || 'CONNECTED',
        powerState: h.power_state,
        vmCount: vmHostKnown ? (vmCountByHost[h.host] || 0) : null,
        cpuCores: null, cpuTotalMhz: null, memTotalMB: null,   // v2.733(C2-06): REST 목록에 없다 — 0 이 아니라 모른다(restUnknown 'hostCapacity')
      })),
      vms: vms.map((m) => ({
        id: `${vc.id}:${m.vm}`,
        vcenterId: vc.id,
        name: m.name,
        powerState: m.power_state,
        cpuCount: m.cpu_count,
        memMB: m.memory_size_MiB,
      })),
      datastores: datastores.map((d) => {
        // 사용량/사용률은 '바이트' 기준으로 먼저 계산한 뒤 GB로 반올림한다 — capacity·free를 각각
        // GB로 반올림한 뒤 빼면 반올림 오차가 usedGB/usagePct에 누적된다.
        // v2.597(감사 C2597-08): free_space 가 없으면 사용량을 계산하지 않는다 — 0 으로 두면 사용률 100% 라는 거짓이 된다.
        // v2.733(C2-06): capacity 가 없으면 용량도 0 이 아니라 **모른다**(null) — 용량을 모르면 사용량·여유도 판정하지 않는다
        //   (예전 `d.capacity || 0` 은 '0 GB 데이터스토어' 를 만들고 그 DS 를 사용량 미상에서도 빠뜨렸다 — store.dsUsageUnknownOf).
        const capBytes = numOrNull(d.capacity);
        const freeBytes = capBytes == null ? null : numOrNull(d.free_space);
        const usedBytes = freeBytes == null ? null : Math.max(0, capBytes - freeBytes);
        const capacityGB = capBytes == null ? null : Math.round(capBytes / 1024 ** 3);
        const freeGB = usedBytes == null ? null : Math.round(freeBytes / 1024 ** 3);
        const usedGB = usedBytes == null ? null : Math.round(usedBytes / 1024 ** 3);
        return {
          id: `${vc.id}:${d.datastore}`,
          vcenterId: vc.id,
          name: d.name,
          type: d.type,
          capacityGB,
          freeGB,
          usedGB,
          usagePct: capBytes > 0 && usedBytes != null ? Math.round((usedBytes / capBytes) * 100) : null, // capBytes null 이면 null > 0 이 거짓
          accessible: typeof d.accessible === 'boolean' ? d.accessible : true, // REST 목록에 있으면 그 값(없으면 예전대로)
        };
      }),
      networks: networks.map((n) => ({
        id: `${vc.id}:${n.network}`,
        vcenterId: vc.id,
        name: n.name,
        type: n.type,
      })),
      alarms: [],
    };
  } finally {
    await client.logout();
  }
}

/**
 * Central-portal puller: periodically fetch each registered collector agent's
 * /api/collector/export and merge its host→power into shared state. Per-host
 * samples are also written to the local DB (key rmt:<host>) so the host detail
 * popup can show merged history. Failures are isolated per collector.
 */

import { noteLiveKey } from '../idrac/historyLinks.js';
import { readJsonCapped, EDGE_EXPORT_MAX_BYTES } from '../util/readCapped.js'; // v2.583: 엣지 응답 크기 상한
import { config } from '../config.js';
import { loadCollectors, registryLoadError } from './registry.js';
import { isMockMode } from '../mock/demo/flags.js';
import { demoEdgeTick } from '../mock/demo/edgeSeed.js'; // v2.708: 데모 엣지(mock- · .demo.invalid)는 접속하지 않는다
import { isPullTarget } from './pullTarget.js';   // v3.74.1: pull 대상 판정 하나(판정 증거와 공유)
import { notePowerSender, prunePowerSenders } from './powerSenders.js';   // v3.74.1(반증 4회차 F): '전력을 보내는가' 를 재시작 뒤에도
import { setRemoteHost, clearCollectorHosts, setCollectorStatus, getCollectorStatus, clearStaleRemote, hostsOfOtherCollectors, remoteSeriesKey } from './state.js';
import { setCollectorServers, sanitizeEdgeExport, sensorDetailCursorOf } from './remoteInventory.js';
import { getDb } from '../idrac/db.js';
import { describeError } from '../util/errors.js';
import { fetchNo503Retry } from '../util/postNo503Retry.js'; // v2.744(감사 후속 FB-1): 503 은 다시 묻지 않는 받기 — 한 벌
import { identityIssue } from './registry.js';
import { withOutboundTag } from '../util/outboundStats.js';
import { poolRun } from '../util/pool.js';
import { summarizeRegistryError } from '../util/registryCore.js'; // v2.744(회귀 검토 리드): 엣지 export 503 사유는 요약만

/**
 * v2.601(감사 WEB2601-02): 데이터 흐름 지도의 '중앙 → 엣지' 기록은 주소(origin+경로 접두)로 엣지를 찾는다 —
 * 같은 주소를 두 수집 서버가 쓰면 기록이 첫 엣지에 합쳐졌다. 이 호출이 **어느 수집 서버의 것인지**는 여기서
 * 알므로 id 를 태그로 붙인다.
 */
const pullTagged = (c, opts) => withOutboundTag(c.id, () => pullOne(c, opts));

let timer = null;
const fails = new Map(); // collectorId -> 연속 실패 사이클 수(상태 깜빡임 방지용)
const inflight = new Set(); // 즉시 당김 진행 중인 collectorId — 주기 폴/중복 즉시당김과 겹침 방지

/**
 * v2.620(EDGE2620-02): 직전 주기에 실패한 엣지(suspect)는 **재시도 없이 1회만**(retries 0) 당긴다. 예전에는 응답 없는(블랙홀·
 *   방화벽 DROP) 엣지 하나가 `시한 20초 × 3회 + 백오프 ≈ 61초` 동안 워커 1개를 잡아, 불통 엣지가 동시 개수(기본 4)만큼 있으면
 *   정상 엣지의 pull 이 전부 그 뒤로 밀리고 주기(60초)를 넘겨 재진입 가드가 다음 틱을 건너뛰었다(정상 엣지까지 pull 간격 2~3배).
 *   시한은 줄이지 않는다 — 고RTT 로 원래 느린 엣지가 한 번 실패한 뒤 짧은 시한에 갇혀 영영 회복하지 못하는 것을 막는다.
 *   재시도는 한 번 성공하면(fails=0) 되돌아온다.
 */
export const SUSPECT_RETRIES = 0;
export function pullOptionsFor(failCount) {
  return { retries: failCount >= 1 ? SUSPECT_RETRIES : 2 };
}

/**
 * v2.743(감사 EDGE-01): 엣지가 export 를 **이유와 함께** 거절한 비-2xx(지금은 503 `registryUnreadable` — 엣지 iDRAC 등록부를 읽지 못함)를
 *   그 이유가 보이는 오류로 바꾼다. 예전에는 상태 코드만 남아('export -> 503 Service Unavailable') 엣지 장애와 구별되지 않았다.
 *   어느 경우든 **던진다** — 호출부(pullNowInner)는 setCollectorServers 를 부르지 않으므로 직전 스냅샷이 남는다(빈 목록으로 지우지 않는다).
 *   본문은 작게만 읽는다(16KB — 이 응답에 데이터는 없다). 읽지 못하면 예전 문구 그대로.
 */
export const EDGE_REASON_TEXT = Object.freeze({
  registryUnreadable: '엣지 iDRAC 등록부(idrac.json)를 읽지 못함',
});
/**
 * v2.744(감사 EDGE-02): 거절 사유마다 **사람이 할 일**(주기 경고 문구가 쓴다). 키는 EDGE_REASON_TEXT 와 같다 — 응답이 없던 것이 아니라
 *   엣지가 이유를 밝혀 거절했으므로 '주소·방화벽' 이 아니라 그 엣지의 상태를 본다.
 */
export const EDGE_REASON_FIX = Object.freeze({
  registryUnreadable: '그 엣지의 설정 폴더(CONFIG_DIR)에서 idrac.json 과 손상 보존본(idrac.json.corrupt.*)을 확인하세요',
});
export async function exportFailError(res) {
  const base = `export -> ${res.status} ${res.statusText || ''}`.trim();
  let body = null;
  try { body = await readJsonCapped(res, 16 * 1024, '엣지 export 오류 응답'); } catch { try { await res.body?.cancel?.(); } catch { /* 이미 소비 */ } }
  const code = body && typeof body.reason === 'string' && Object.hasOwn(EDGE_REASON_TEXT, body.reason) ? body.reason : null;
  if (!code) return new Error(base);
  // v2.744(회귀 검토 리드 — RY 보고): detail 을 그대로 싣지 않는다 — 2.743 엣지는 등록부 JSON.parse 오류 **원문**(손상된 idrac.json 의 조각 — 비밀번호가
  //   들어 있을 수 있다)을 보냈고 이 문구는 수집 서버 상태·콘솔·화면에 실린다. 2.744 엣지는 registryError(코드·위치)를 함께 보내므로 그것으로 다시 만들고,
  //   없으면 원문을 같은 분류(summarizeRegistryError)로 요약한다.
  const rawDetail = typeof body.detail === 'string' ? body.detail.slice(0, 400) : '';
  const re = body.registryError && typeof body.registryError === 'object' && !Array.isArray(body.registryError) ? body.registryError : null;
  const detail = (rawDetail || re) ? (summarizeRegistryError(re ? { ...re, reason: rawDetail } : { reason: rawDetail })?.text || '') : '';
  const err = new Error(`${EDGE_REASON_TEXT[code]}(${code}, HTTP ${res.status})${detail ? ` — ${detail}` : ''} · 중앙은 직전에 받은 서버·전력을 유지합니다`);
  err.edgeReason = code;          // 상태(edgeReason)·통신 지도 사유가 읽는다 — 다시 당겨도 같은 결과라 호출부가 저하 유예를 주지 않는다
  // v2.744(감사 EDGE-04): 거절 본문이 실어 온 엣지 정체(version·agent·hostname — 정상 export 와 같은 값, 비밀 없음). 정제는 성공 경로와
  //   **같은 함수**(sanitizeEdgeExport — 글자·길이 상한)를 쓴다. 수집 서버 상태는 인메모리라 중앙 재시작 뒤 처음부터 503 이면 버전이
  //   비어 '버전 미상'(iLO 전용 스캔 보류·파트 장애/CVP 판정)이 등록부가 복구될 때까지 이어졌다. 구버전 엣지 본문에는 없다 = 빈 값.
  const ident = sanitizeEdgeExport(body);
  err.edgeIdentity = { version: ident.version, agent: ident.agent, hostname: ident.hostname };
  return err;
}

/**
 * v2.744(감사 EDGE-04): 거절 오류가 실어 온 엣지 정체 중 **읽은 값만**(빈 값은 직전 상태의 값을 지우지 않는다). 순수.
 * @returns {{version?:string, agent?:string, hostname?:string}}
 */
export function edgeIdentityPatch(err) {
  const id = err?.edgeIdentity;
  if (!id || typeof id !== 'object') return {};
  const out = {};
  for (const k of ['version', 'agent', 'hostname']) if (typeof id[k] === 'string' && id[k]) out[k] = id[k];
  return out;
}

/*
 * v2.744(감사 EDGE-02 = RECENT-03): 엣지 export 를 당길 때 **503 은 호출 안에서 다시 묻지 않는다**.
 *   엣지 export 의 503 은 지속형이다(v2.743 registryUnreadable — Retry-After 60 · no-store, 이 상태는 400·800ms 뒤에도 그대로다).
 *   예전 resilientFetch(retries 2)는 그 503 을 Retry-After(30초 상한 × 1~1.5)만큼 두 번 기다려, 첫 실패 pull 이 약 75초 걸렸다(재현 r3·a3
 *   — 동시 4 워커 중 하나를 붙잡고 주기를 넘겨 다음 틱을 건너뛰게 했다). 위임 스캔 직후 즉시 당김은 호출마다 같은 대기였다.
 *   다음 주기(기본 60초)가 다시 당기므로 잃는 것은 없다(실패 분기는 직전 스냅샷을 지우지 않는다).
 *   그 밖의 재시도 대상(408·425·429·500·502·504)과 연결 오류는 **예전처럼** 호출 안에서 재시도한다.
 * v2.744(감사 후속 FB-1): 이 규칙의 GET 판 사본(fetchExportNo503Retry)을 지우고 util/postNo503Retry.js 하나(fetchNo503Retry 이름)를 쓴다 —
 *   두 벌의 차이는 재시도 로그(onRetry)뿐이었고 그 함수가 onRetry 를 받게 됐다. 재시도 로그 문장은 아래 pullOne 이 그대로 만든다
 *   (로그 분석 규칙 collector-pull-retry 가 그 줄을 읽는다 — audit2744c ⑥ 이 고정).
 */
async function pullOne(c, { retries = 2, signal = null } = {}) {
  // 고RTT·일시적 네트워크 오류는 재시도로 흡수(단발 실패로 '연결 안 됨' 되는 문제 해결).
  // v2.742(감사 EDGE-01): 마지막으로 저장한 export 의 센서 상세 커서를 보낸다 — 엣지는 그 뒤로 바뀌지 않은 서버의 상세를 뺀다.
  //   커서가 없으면(첫 pull·중앙 재시작·직전 저장이 불완전) 쿼리를 싣지 않는다 = 전량. 구버전 엣지는 쿼리를 무시하고 전량을 준다.
  // v2.744(감사 EDGE-02): 503(지속형 거절)은 호출 안에서 다시 묻지 않는다(fetchNo503Retry — 위 머리말).
  const sdSince = sensorDetailCursorOf(c.id);
  // v2.744(회귀 검토 GC-R3): 마지막 재시도 시각 — 거절(edgeReason)이 앞선 일시 오류·시한 재시도 뒤에 왔으면 그 앞 시간(preRejectMs)을
  //   오류에 실어 주기 경고가 '거절' 이 아니라 '실패(응답 없음·일시 오류)' 쪽에 세게 한다. 재시도 직전 백오프 대기(수백 ms)는 거절 쪽에 남는다(근사).
  const t0 = Date.now(); let lastRetryAt = 0;
  const retryLog = {
    retries,
    onRetry: (i) => console.warn(`[collector] ${c.id} 재시도 ${i.attempt} (${i.error || 'HTTP ' + i.status})`),
  };
  const res = await fetchNo503Retry(`${c.url}/api/collector/export${sdSince ? `?sdSince=${encodeURIComponent(sdSince)}` : ''}`, {
    headers: { Accept: 'application/json', ...(c.token ? { 'X-Collector-Token': c.token } : {}) },
    timeoutMs: config.collector.timeoutMs, ...(signal ? { signal } : {}),
  }, { ...retryLog, onRetry: (i) => { lastRetryAt = Date.now(); retryLog.onRetry(i); } });
  if (res.status === 401 || res.status === 403) throw new Error('수집 서버 토큰 불일치(인증 실패)');
  if (!res.ok) {
    const e = await exportFailError(res);
    if (e.edgeReason && lastRetryAt > t0) e.preRejectMs = lastRetryAt - t0;
    throw e;
  }
  // v2.583: 해제 후 크기 상한(gzip 폭탄 방어 — util/readCapped.js).
  // v2.602(감사 CEN2602-01 high): 응답을 **쓰는 필드만·아는 타입으로** 좁힌 뒤에 쓴다 — 오염된 원소 하나(예:
  //   serviceTag:{toString:1})가 함대 전체 물리 서버 집계·온도·3단 지도를 죽이지 못하게(remoteInventory.js 머리말).
  const data = sanitizeEdgeExport(await readJsonCapped(res, EDGE_EXPORT_MAX_BYTES, '엣지 export 응답'));
  // v2.693: 주기 상한을 넘겨 버려진 주기의 늦은 응답은 쓰지 않는다 — 새 주기가 같은 수집 서버를 이미 다시 당기고 있을 수 있다.
  if (signal?.aborted) throw new Error('pull 주기 상한 초과로 버린 응답');
  // 응답 대기(재시도 포함 최대 60초+) 중 이 수집기가 삭제/비활성됐을 수 있다 — 그대로 쓰면
  // 관리 라우트의 정리(clear)를 뒤늦게 도착한 이 쓰기가 되돌려 유령 데이터가 재등장한다.
  const still = loadCollectors().find((x) => x.id === c.id && x.enabled !== false);
  if (!still) return { hosts: 0, skipped: 'removed-or-disabled' };
  const db = await getDb();
  const ts = Date.now();
  // v2.605(CEN2605-03): 다른 수집 서버가 지금 보고 중인 호스트명 — 같은 이름이면 다른 법인의 다른 서버다.
  //   그 호스트의 DB 계열 키는 `rmt:<collectorId>:<host>` 로 나눈다(두 법인이 한 계열을 공유하면 서로의 표본을 dupSkipped 로
  //   건너뛰고 추이가 두 서버의 값을 오간다). ⚠ **충돌이 없는 호스트는 예전 키 `rmt:<host>` 그대로**다 — 키를 전부 바꾸면
  //   운영 중인 모든 원격 서버의 전력 이력이 끊긴다. 충돌이 처음 생긴 호스트만 그때부터 새 계열로 적재된다(정직 기록).
  // v2.606 RECENT2606-02: 충돌은 신선한 항목 + **현재 활성(enabled)** 수집기끼리만 — 죽은·비활성 엣지의 잔재로 키를 바꾸지 않는다.
  const activeIds = new Set(loadCollectors().filter((x) => x.enabled !== false).map((x) => x.id));
  const otherHosts = hostsOfOtherCollectors(c.id, { now: ts, activeIds });
  const hasSeries = (k) => (typeof db.latest === 'function' ? db.latest(k) != null : false); // 충돌 결정 영속: 전용 계열이 DB 에 있으면 계속 그 키
  const hostConflicts = [];
  clearCollectorHosts(c.id);
  let hosts = 0;
  let dupSkipped = 0; // 이미 적재한 ts 의 재전송(엣지가 새 표본을 아직 만들지 않았다) — 이중 계수 방지로 건너뜀
  // 출처 서버 단위로 한 번만 집계하기 위한 set(구버전 수집기가 별칭별 중복 행을 보내도 중앙이 흡수).
  const seenServers = new Set();
  const samples = []; // 호스트별 개별 INSERT(각각 자체 커밋+fsync) 대신 한 트랜잭션으로 배치 적재
  for (const h of data?.power?.byHost || []) {
    const host = String(h.host || '').trim().toLowerCase();
    if (!host || h.watts == null) continue;
    // 전력값 범위 검증 — 음수/비현실값은 거른다(수집서버가 KPI를 오염시키지 못하게).
    const watts = Number(h.watts);
    if (!Number.isFinite(watts) || watts < 0 || watts > 1_000_000) continue;
    // 같은 수집기에서 온 동일 서버(serverId)가 여러 별칭으로 중복 보고되면 첫 행만 반영한다.
    if (h.serverId != null) { if (seenServers.has(h.serverId)) continue; seenServers.add(h.serverId); }
    // 위조/오류 미래 타임스탬프는 거부('최신 ts 승리' 로직을 가리지 못하게) — 5분 skew 초과면 수신 시각 사용.
    const sTs = (Number.isFinite(h.ts) && h.ts > 0 && h.ts <= ts + 5 * 60_000) ? h.ts : ts;
    const { key: serverId, conflict } = remoteSeriesKey(c.id, host, otherHosts, hasSeries);
    if (conflict && hostConflicts.length < 64) hostConflicts.push(host);
    const sample = { watts, ts: sTs, datacenter: data.datacenter || c.datacenter, collectorId: c.id, serverName: h.serverName, serverId: h.serverId, serviceTag: h.serviceTag || '', model: h.model || '', vcenterId: c.vcenterId || '', source: 'remote', dbKey: serverId, ...(conflict ? { hostConflict: true } : {}) };
    setRemoteHost(host, sample);
    noteLiveKey(serverId, h.serviceTag);   // v3.128: 전환 전 중앙 수집 이력을 서비스 태그로 잇는다
    hosts++;
    // v2.598 DB2598-02: 엣지 export 는 서버별 **최신 표본 1건**을 매 pull(60초)마다 같은 ts 로 다시 준다.
    // 그대로 적재하면 power_hourly 의 sum/cnt 가 pull 횟수만큼 이중 계수되고(엣지 수집 주기와 무관하게
    // 60초마다 1표본), 멈춘 서버의 마지막 값이 계속 쌓여 시간 평균을 끌고 간다. DB 가 이미 가진 최신 ts
    // (withLatestCache — 재시작 뒤에도 DB 에서 시드된다) 이하인 표본은 건너뛰고 개수를 상태에 밝힌다.
    const prevTs = typeof db.latest === 'function' ? db.latest(serverId)?.ts : null;
    if (prevTs != null && sTs <= prevTs) { dupSkipped++; continue; }
    samples.push({ serverId, watts, ts: sTs });
  }
  // v3.80 2차: 쓰기 차례를 기다리는 비동기판 먼저(idrac/db.js insertManyAsync).
  try { if (db.insertManyAsync) await db.insertManyAsync(samples); else if (db.insertMany) db.insertMany(samples); else for (const sm of samples) db.insert(sm.serverId, sm.watts, sm.ts); }
  catch (e) { console.warn(`[collector] ${c.id} 원격 전력 적재 실패:`, e.message); }
  // 서버 분석용 인벤토리 병합: 엣지가 보낸 서버 목록(자격증명 없음)을 그 수집기 것으로 교체
  // 저장한다. 위임 법인 서버가 중앙 '서버 분석'에 나타난다. 구버전 엣지는 servers가 없어 빈 배열.
  const sd = setCollectorServers(c.id, data.datacenter || c.datacenter, data.servers || [], { sdCursor: data.sdCursor, sdSince }) || { kept: 0, missing: 0 };
  // v2.742(EDGE-01): 엣지가 뺐는데 중앙에 직전 값이 없던 상세(겹친 pull 등) — 그 서버는 이번 주기 상세가 비고 다음 pull 은 전량이다(조용히 넘기지 않는다).
  if (sd.missing) console.warn(`[collector] ${c.id} 센서 상세 ${sd.missing}대를 엣지가 '변경 없음' 으로 뺐는데 중앙에 직전 값이 없습니다 — 다음 pull 에서 전량을 받습니다.`);
  const sdr = data.serversDropped;
  const serversDropped = sdr && (sdr.notObject + sdr.badId + sdr.overCount) > 0 ? sdr : null;
  if (serversDropped) console.warn(`[collector] ${c.id} export 서버 원소 ${sdr.notObject + sdr.badId + sdr.overCount}개를 버림(객체 아님 ${sdr.notObject} · id 오류 ${sdr.badId} · 상한 초과 ${sdr.overCount})`);
  // v2.771(점검 R6-F4-1): export power.byHost 를 상한(REMOTE_BYHOST_MAX)·형식으로 버린 수 — serversDropped 와 같은 규약(0 이면 null).
  const bhr = data.byHostDropped;
  const byHostDropped = bhr && (bhr.notObject + bhr.overCount) > 0 ? bhr : null;
  if (byHostDropped) console.warn(`[collector] ${c.id} export 전력 원소 ${bhr.notObject + bhr.overCount}개를 버림(객체 아님 ${bhr.notObject} · 상한 초과 ${bhr.overCount})`);
  const identity = identityIssue(c, data, loadCollectors().map((x) => x.id));
  if (identity) console.warn(`[collector] ${c.id} 정체 불일치: ${identity.reason}`);
  if (hostConflicts.length) console.warn(`[collector] ${c.id} 다른 수집 서버와 같은 호스트명 ${hostConflicts.length}개(${hostConflicts.slice(0, 5).join(', ')}) — 법인별로 따로 집계하고 전력 이력 키를 나눈다`);
  return { hosts, duplicateSkipped: dupSkipped, hostConflicts: hostConflicts.length ? hostConflicts : null, version: data.version, datacenter: data.datacenter || c.datacenter, servers: Array.isArray(data.servers) ? data.servers.length : 0, serversDropped, byHostDropped, serversCoerced: data.serversCoerced || 0, authDeny: data.authDeny || null, agent: data.agent || '', hostname: data.hostname || '', identity, mock: data.mock === true,
    // v2.742(EDGE-01): 센서 상세 변경분 — 직전 값을 다시 쓴 수 · 직전 값이 없어 비운 수(커서를 보낸 pull 일 때만)
    sensorDetailDelta: sdSince ? { kept: sd.kept, missing: sd.missing } : null };
}

/**
 * v2.605(EDGE2605-03): pull 성공 결과 → 수집 서버 상태. 주기 pull 과 즉시 당김(pullCollectorByAgent)이 **같은 헬퍼**를 쓴다 —
 * 예전에는 즉시 당김이 mock·authDeny·serversDropped·serversCoerced 를 빼고 상태를 통째로 교체해, 다음 주기까지 통신 지도의
 * 'mock' 사유와 인증 거부 통계가 사라졌다(v2.548 H5 '통째로 바꾸면 정보가 사라진다' 의 형제 경로).
 */
/**
 * v2.775(사용자 보고 '수집서버 자동 업그레이드가 안되'): 성공한 pull 이 상태를 통째로 바꾸면서 업그레이드 push 결과(upgrade)까지 지웠다 —
 *   화면의 '업그레이드 실패' 가 다음 pull(수십 초)에 사라져 왜 실패했는지 볼 수 없었다. 직전 상태의 upgrade 만 이어 붙인다.
 */
export function withUpgradeKept(id, next) {
  const prev = getCollectorStatus(id);
  return prev && prev.upgrade && typeof prev.upgrade === 'object' ? { ...next, upgrade: prev.upgrade } : next;
}

export function statusFromPull(r) {
  return { ok: true, hosts: r.hosts, duplicateSkipped: r.duplicateSkipped ?? 0, version: r.version, datacenter: r.datacenter, authDeny: r.authDeny ?? null, serversDropped: r.serversDropped || null, byHostDropped: r.byHostDropped || null, serversCoerced: r.serversCoerced || 0, hostConflicts: r.hostConflicts || null, error: null, agent: r.agent, hostname: r.hostname, identity: r.identity || null, mock: !!r.mock, sensorDetailDelta: r.sensorDetailDelta || null };
}

/*
 * 재진입 가드 — 저하된 수집기(재시도 포함 60초+)가 있으면 주기가 겹쳐 같은 수집기의 clearCollectorHosts/setRemoteHost 가
 * 교차 실행돼 호스트가 일시 증발한다.
 * ⚠⚠ v2.693(2026-10-04 운영 사고): 이벤트 루프가 701초 멈춘 뒤 **pull 이 다시 돌지 않았다** — 멈춤이 풀린 뒤 `[collector]` 줄이
 *   하나도 없었고(성공도 실패도 없다 = 시도하지 않았다) 위임 법인 데이터 전부가 낡아 갔다. 가드가 '끝나지 않은 주기' 에 걸린 채
 *   남으면 이후 모든 틱이 조용히 건너뛰어진다(그 주기가 왜 끝나지 않았는지는 로그로 확정하지 못했다 — 정직 기록).
 *   그래서 주기에 **상한**(PULL_CYCLE_MAX_MS — 기본 max(주기 × 3, 5분))을 두고, 넘긴 주기를 만나면 ① 경고를 남기고 ② 그 주기의
 *   요청을 abort 하고 ③ 가드를 풀어 새 주기를 시작한다. 버려진 주기가 아직 붙잡고 있는 수집 서버는 새 주기가 건너뛴다(교차 실행 방지).
 *   가드는 주기 번호로 들고 있어 늦게 끝난 옛 주기가 새 주기의 가드를 풀지 않는다.
 */
let pulling = 0;                 // 진행 중인 주기 번호(0 = 없음)
let cycleSeq = 0;
let cycleStartedAt = 0;
let cycleAbort = null;
const cycleBusy = new Map();     // 주기 pull 이 붙잡고 있는 collectorId → 시작 시각(버려진 주기 포함)
const pullerStats = { cycles: 0, lastStartAt: null, lastEndAt: null, lastTookMs: null, stuckReleases: 0, lastStuckAt: null, lastStuckAgeMs: null, skippedBusy: 0, registryUnreadableAt: null };

/** 주기 상한(ms) — env COLLECTOR_PULL_CYCLE_MAX_MS(빈 값·0 은 기본), 하한 60초. */
export function pullCycleMaxMs(intervalMs = config.collector.pullIntervalMs, env = process.env.COLLECTOR_PULL_CYCLE_MAX_MS) {
  const v = Number(env);
  if (env != null && String(env).trim() !== '' && Number.isFinite(v) && v > 0) return Math.max(60_000, Math.floor(v));
  return Math.max(5 * 60_000, (Number(intervalMs) > 0 ? Number(intervalMs) : 60_000) * 3);
}

/** v2.693: 주기 상태(서비스 점검·iDRAC 통합 추이 배너가 읽는다). 진행 중 주기의 나이를 함께 준다. */
export function pullerStatus(now = Date.now()) {
  return {
    ...pullerStats, intervalMs: config.collector.pullIntervalMs, cycleMaxMs: pullCycleMaxMs(),
    running: !!pulling, runningForMs: pulling ? Math.max(0, now - cycleStartedAt) : null, busy: cycleBusy.size,
  };
}

/**
 * v2.693: 주기 상태 판정(순수) — 서비스 점검 '원격 수집기' 행. '기록이 있다' 를 '돌고 있다' 로 읽지 않는다.
 * @returns {{ status:'ok'|'warn'|'off', detail:string }}
 */
export function pullerHealth(st, now = Date.now()) {
  if (!st || !(st.intervalMs > 0)) return { status: 'off', detail: 'pull 주기 꺼짐(COLLECTOR_PULL_INTERVAL_MS=0)' };
  const sec = (ms) => `${Math.round(ms / 1000)}초`;
  const min = (ms) => (ms >= 120_000 ? `${Math.round(ms / 60_000)}분` : sec(ms));
  if (st.running && st.runningForMs > st.cycleMaxMs) return { status: 'warn', detail: `pull 주기가 ${min(st.runningForMs)}째 끝나지 않았습니다(상한 ${min(st.cycleMaxMs)} — 다음 틱에 버리고 다시 시작합니다)` };
  const lastEnd = st.lastEndAt || st.lastStartAt;
  if (lastEnd && now - lastEnd > Math.max(st.cycleMaxMs, st.intervalMs * 3) && !st.running) {
    return { status: 'warn', detail: `마지막 pull 주기가 ${min(now - lastEnd)} 전에 끝났습니다(주기 ${sec(st.intervalMs)}) — pull 이 돌지 않고 있습니다` };
  }
  const stuck = st.lastStuckAt && now - st.lastStuckAt < 24 * 3600_000 ? ` · 최근 24시간에 끝나지 않은 주기를 버림 ${st.stuckReleases}회(마지막 ${min(now - st.lastStuckAt)} 전)` : '';
  const took = st.lastTookMs != null ? ` · 직전 주기 ${sec(st.lastTookMs)}` : '';
  return { status: stuck ? 'warn' : 'ok', detail: `pull 주기 ${sec(st.intervalMs)}${took}${stuck}` };
}

export async function pullNow() {
  if (pulling) {
    const age = Date.now() - cycleStartedAt;
    const max = pullCycleMaxMs();
    if (age <= max) return;
    pullerStats.stuckReleases += 1; pullerStats.lastStuckAt = Date.now(); pullerStats.lastStuckAgeMs = age;
    console.warn(`[collector] pull 주기가 ${Math.round(age / 1000)}초째 끝나지 않아(상한 ${Math.round(max / 1000)}초) 그 주기를 버리고 새 주기를 시작합니다 — 아직 응답을 기다리는 수집 서버 ${cycleBusy.size}곳은 이번 주기에서 건너뜁니다. (누적 ${pullerStats.stuckReleases}회)`);
    try { cycleAbort?.abort(new Error('pull 주기 상한 초과')); } catch { /* 이미 끝남 */ }
    pulling = 0; cycleAbort = null;
  }
  const my = ++cycleSeq;
  pulling = my; cycleStartedAt = Date.now();
  const ac = new AbortController(); cycleAbort = ac;
  pullerStats.cycles += 1; pullerStats.lastStartAt = cycleStartedAt;
  try { await pullNowInner(ac.signal); } finally {
    if (pulling === my) {
      pulling = 0; cycleAbort = null;
      pullerStats.lastEndAt = Date.now(); pullerStats.lastTookMs = pullerStats.lastEndAt - cycleStartedAt;
    }
  }
}

/** 테스트 전용. */
export function _resetPullerForTest() {
  pulling = 0; cycleSeq = 0; cycleStartedAt = 0; cycleAbort = null; cycleBusy.clear(); fails.clear(); inflight.clear();
  Object.assign(pullerStats, { cycles: 0, lastStartAt: null, lastEndAt: null, lastTookMs: null, stuckReleases: 0, lastStuckAt: null, lastStuckAgeMs: null, skippedBusy: 0, registryUnreadableAt: null });
}
/** 테스트 전용 — 주기 시작 시각을 과거로 돌린다(상한 경과 재현). */
export function _ageCycleForTest(ms) { cycleStartedAt -= ms; }

// v3.74.1: pull 대상 판정 하나(collector/pullTarget.js — 서비스 점검 '전력 수집' 행의 판정 증거와 같은 함수). 예전 import 경로를 위해 다시 내보낸다.
export { isPullTarget };

/**
 * 특정 에이전트(수집 서버)만 즉시 1회 당긴다 — 위임/PUSH 스캔이 엣지에 서버를 현지 등록한
 * 직후 호출하면, 다음 주기(기본 60초)를 기다리지 않고 바로 중앙 인벤토리·전력에 반영된다.
 * 주기 폴(pullNow)·다른 즉시 당김과 겹치면 건너뛴다(그쪽이 곧 반영하므로 무해).
 * @returns {Promise<boolean>} 실제로 당겼으면 true.
 */
export async function pullCollectorByAgent(agentName) {
  const key = String(agentName || '').trim().toLowerCase();
  if (!key) return false;
  const c = loadCollectors().find((x) => isPullTarget(x)
    && (String(x.id || '').toLowerCase() === key || String(x.name || '').toLowerCase() === key));
  if (!c) return false;
  if (pulling || inflight.has(c.id) || cycleBusy.has(c.id)) return false; // 주기 폴/중복과 겹치지 않게
  inflight.add(c.id);
  try {
    // v2.744(감사 EDGE-02): 주기 pull 과 같은 재시도 규칙(pullOptionsFor) — 예전에는 옵션 없이 늘 retries 2 라, 직전 주기에 실패한 엣지도
    //   위임 스캔 직후 즉시 당김(즉시·30초 뒤 2회)마다 재시도·백오프를 다시 기다렸다.
    const r = await pullTagged(c, pullOptionsFor(fails.get(c.id) || 0));
    fails.set(c.id, 0);
    setCollectorStatus(c.id, withUpgradeKept(c.id, statusFromPull(r)));
    if (!r.skipped) notePowerSender(c.id, r.hosts);   // v3.74.1(반증 4회차 F): 재시작 뒤에도 '전력을 보내던 곳' 을 안다
    return true;
  } catch (err) {
    // 실패해도 다음 주기 폴러가 재시도 — 여기선 조용히 로그만(즉시 반영은 best-effort).
    console.warn(`[collector] '${key}' 즉시 당김 실패: ${describeError(err).message}`);
    return false;
  } finally { inflight.delete(c.id); }
}

async function pullNowInner(signal = null) {
  // v2.708: 데모(mock) 모드면 데모 엣지의 인메모리 상태를 채운다(접속 없음). mock 이 아니면 아무것도 하지 않는다.
  //   기다리지 않는다(실제 pull 주기를 늦추지 않게) — 겹침은 demoEdgeTick 이 스스로 막는다.
  if (isMockMode()) demoEdgeTick().catch((e) => console.warn(`[collector] 데모 엣지 틱 실패: ${e?.message || e}`));
  // 즉시 당김이 진행 중인 수집기는 이번 주기에서 건너뛴다(같은 수집기 pullOne 교차 실행 방지).
  // v2.620(EDGE2620-02): 직전 실패 엣지는 큐 뒤로(아래 주석).
  const enabled = loadCollectors().filter((c) => isPullTarget(c) && !inflight.has(c.id));
  // v2.693: 버려진 주기가 아직 붙잡고 있는 수집 서버는 건너뛴다(같은 수집 서버 pullOne 교차 실행 방지) — 개수는 상태에 남긴다.
  //   단 그 pull 마저 상한의 2배를 넘겼으면 영영 끝나지 않는 것으로 보고 놓아준다 — 놓지 않으면 그 수집 서버는 다시는 pull 되지 않는다.
  const nowMs = Date.now(); const maxMs = pullCycleMaxMs();
  for (const [id, at] of cycleBusy) {
    if (nowMs - at > maxMs * 2) { cycleBusy.delete(id); console.warn(`[collector] ${id} pull 이 ${Math.round((nowMs - at) / 1000)}초째 끝나지 않아 놓아줍니다 — 이번 주기에서 다시 당깁니다.`); }
  }
  const held = enabled.filter((c) => cycleBusy.has(c.id));
  if (held.length) pullerStats.skippedBusy += held.length;
  const collectors = orderForPull(enabled.filter((c) => !cycleBusy.has(c.id)), (id) => fails.get(id) || 0);
  // 레지스트리에서 제거/교체된 수집기의 잔류 호스트·상태 자동 정리(감사 M12) — 과거엔 수동
  // power-purge에서만 정리돼 유령 항목이 전력 합산을 오염시켰다.
  // v2.771(점검 R6-F4-2): 등록부를 **읽지 못한** 동안에는 정리하지 않는다 — 빈 목록은 '등록된 수집 서버가 없다' 가 아니라 '모른다' 다.
  //   예전에는 손상 직후 빈 집합으로 불러 전 수집 서버의 원격 전력·상태를 즉시 지웠다('못 읽은 값은 0 이 아니다'). 남은 값은 state 의 신선도 판정이 낡게 표시한다.
  let regErr = null;
  try { regErr = registryLoadError(); } catch (e) { regErr = { at: Date.now(), reason: e?.message || String(e) }; }
  if (regErr) {
    if (!pullerStats.registryUnreadableAt) console.warn(`[collector] 수집 서버 등록부(collectors.json)를 읽지 못해 이번 주기 pull·잔류 정리를 건너뜁니다(${summarizeRegistryError(regErr)?.text || '사유 미상'}) — 설정 › 엣지·원격 › 수집 서버(원격)에서 보존본을 되돌리거나 다시 저장하세요.`);
    pullerStats.registryUnreadableAt = regErr.at || Date.now();
  } else {
    pullerStats.registryUnreadableAt = null;
    try {
      const ids = new Set(loadCollectors().map((c) => c.id));
      clearStaleRemote(ids);
      prunePowerSenders(new Set([...ids].map(String)));   // v3.74.1: 삭제된 수집 서버의 '전력을 보내는가' 기록도(등록부를 읽었을 때만)
    } catch { /* 정리 실패는 폴링에 영향 없음 */ }
  }
  // v2.617: 동시 개수 제한(config.collector.pullConcurrency, 기본 4) — 예전 Promise.all 은 엣지 전부의 응답 사본이
  //   한 순간에 힙에 살았다. fn 이 스스로 catch 하므로 poolRun(첫 rejection 을 올리는 쪽)이 맞다.
  /*
   * v2.620(EDGE2620-02): 직전 주기에 실패한 엣지는 **큐 뒤로** 보낸다(정상 엣지가 먼저 워커를 받는다) + 재시도 0회(pullOptionsFor).
   *   정렬은 안정적이다(같은 그룹 안의 등록 순서는 그대로). 실패 엣지가 쓴 시간을 따로 재서 경고가 원인을 말하게 한다.
   */
  const suspectIds = new Set(collectors.filter((c) => (fails.get(c.id) || 0) >= 1).map((c) => c.id));
  let failedMs = 0; let failedCount = 0;
  // v2.744(감사 EDGE-02): 엣지가 이유를 밝혀 거절한 실패(edgeReason — 등록부 손상 등)는 '응답 없음' 과 따로 센다. 섞으면 주기 경고가
  //   수 ms 만에 거절한 엣지를 '응답하지 않은 엣지 — 주소·방화벽 확인' 으로 말한다(조치가 정반대다).
  let rejectedMs = 0; let rejectedCount = 0; const rejectedBy = {};
  // v2.744(회귀 검토 GC-R3): 거절 앞에 일시 오류·시한 재시도가 있던 엣지 수 — 그 앞 시간은 실패(응답 없음) 쪽에 센다(아래).
  let rejectedAfterRetry = 0;
  const t0 = Date.now();
  await poolRun(collectors, config.collector.pullConcurrency, async (c) => {
    if (signal?.aborted) return;   // v2.693: 버려진 주기는 남은 수집 서버를 새로 시작하지 않는다
    const tStart = Date.now();
    const busyAt = Date.now(); cycleBusy.set(c.id, busyAt);
    try {
      const r = await pullTagged(c, { ...pullOptionsFor(fails.get(c.id) || 0), signal });
      fails.set(c.id, 0);
      setCollectorStatus(c.id, withUpgradeKept(c.id, statusFromPull(r)));
      if (!r.skipped) notePowerSender(c.id, r.hosts);   // v3.74.1(반증 4회차 F): 재시작 뒤에도 '전력을 보내던 곳' 을 안다(값이 바뀔 때만 쓴다)
    } catch (err) {
      const d = describeError(err);
      const isAuth = /인증 실패|토큰/.test(d.message);
      // v2.743(감사 EDGE-01): 엣지가 이유를 밝힌 지속형 거절(registryUnreadable)은 인증 실패처럼 곧바로 '실패' 로 둔다 — 한 주기 저하 유예는
      //   일시 장애를 위한 것이고 이 상태는 다음 주기에도 같다. 사유 코드는 상태 `edgeReason` 으로 싣는다(통신 지도 pull-edge-registry).
      const edgeReason = typeof err?.edgeReason === 'string' ? err.edgeReason : null;
      const n = (fails.get(c.id) || 0) + 1;
      fails.set(c.id, n);
      // 깜빡임 방지: 한 사이클(이미 내부 재시도 포함)만 실패하면 '저하(degraded)'로 두고 직전 데이터·온라인을
      // 유지한다. 두 사이클 연속(또는 명백한 인증 실패) 실패해야 '연결 안 됨'으로 내린다.
      // 실패 상태는 **직전 상태 위에 덮는다**(v2.548 리뷰 H5) — 객체를 통째로 바꾸면 version·agent·hostname 이
      // 사라져 파트 장애 화면의 엣지 분류가 '구버전' 대신 '버전 미상' 으로 떨어진다(조치가 다르다).
      const prevSt = getCollectorStatus(c.id) || {};
      // ⚠ v2.601(감사 WEB2601-06): 깜빡임 방지 유예는 '직전까지 정상이던' 엣지에만 준다. 한 번도 성공하지 못한
      //   엣지(hosts 가 없다 — 성공 경로만 채운다)의 첫 실패를 ok:true(저하)로 두면 닿은 적 없는 엣지가 한 주기
      //   동안 '정상(저하)' 로 보였다. 그때 `at` 은 null 이다 — state.js 는 at 을 '마지막 정상 pull' 로 두는데
      //   (v2.548 H5, 통신 지도 라벨) 비워 두지 않으면 실패 시각이 그 자리에 들어간다.
      const everOk = Number.isFinite(prevSt.hosts);
      if (n >= 2 || isAuth || edgeReason || !everOk) {
        // v2.744(감사 EDGE-04): 거절 본문의 엣지 정체(version·agent·hostname)만 직전 상태 위에 얹는다 — 서버·전력·hosts 는 직전 그대로.
        //   중앙 재시작 뒤 처음부터 거절이면 prevSt 가 비어 '버전 미상' 이 등록부 복구 때까지 이어졌다(iLO 전용 스캔 보류 등).
        //   패치는 version·agent·hostname 키만 담으므로 맨 뒤에 둬도 ok·at 등을 덮지 않는다.
        setCollectorStatus(c.id, { ...prevSt, ok: false, degraded: false, error: d.message, fails: n, edgeReason, ...(everOk ? {} : { at: null, neverOk: true }), ...edgeIdentityPatch(err) });
      } else {
        setCollectorStatus(c.id, { ...prevSt, ok: true, degraded: true, error: d.message, fails: n, edgeReason: null });
      }
      const spent = Date.now() - tStart;
      if (edgeReason) {
        // v2.744(회귀 검토 GC-R3): 거절 응답을 받기 전의 재시도 시간(첫 시도 시한 20초 등)은 '거절' 이 아니라 응답 없음·일시 오류다 —
        //   예전에는 점유 시간 전체(약 41초)를 거절로 세어 경고가 '응답이 없던 것이 아니라' 라고 말했다. 그 앞 시간은 실패 쪽에 센다.
        const pre = Math.min(spent, Math.max(0, Number(err?.preRejectMs) || 0));
        rejectedMs += spent - pre; rejectedCount++; rejectedBy[edgeReason] = (rejectedBy[edgeReason] || 0) + 1;
        if (pre > 0) { failedMs += pre; failedCount++; rejectedAfterRetry++; }
      } else { failedMs += spent; failedCount++; }
      console.warn(`[collector] ${c.id} pull 실패(${n}${n >= 2 ? ' · 재시도 없이 1회' : ''}): ${d.message}`);
    } finally { if (cycleBusy.get(c.id) === busyAt) cycleBusy.delete(c.id); }
  });
  const took = Date.now() - t0;
  // 한 주기가 주기의 절반을 넘기면 알린다 — 동시 개수를 줄인 대가(벽시계 증가)를 조용히 두지 않는다.
  if (collectors.length && config.collector.pullIntervalMs > 0 && took > config.collector.pullIntervalMs / 2) { // 주기 0(끔)에서 수동 pull 은 경고하지 않는다
    console.warn(slowCycleText({ took, count: collectors.length, concurrency: config.collector.pullConcurrency, intervalMs: config.collector.pullIntervalMs, failedCount, failedMs, suspectCount: suspectIds.size, rejectedCount, rejectedMs, rejectedBy, rejectedAfterRetry }));
  }
}

/** v2.620(EDGE2620-02): 직전 실패 엣지를 뒤로(안정 정렬 — 순수). */
export function orderForPull(collectors, failsOf) {
  const ok = []; const bad = [];
  for (const c of collectors) ((failsOf(c.id) || 0) >= 1 ? bad : ok).push(c);
  return [...ok, ...bad];
}

/**
 * v2.620(EDGE2620-02): 주기가 길어진 경고 문구(순수). 불통 엣지가 워커를 점유한 것이 원인이면 그렇게 말한다 — 예전 문구는
 *   원인과 무관하게 '동시 개수를 늘리라' 고만 했다(원인이 불통 엣지면 동시 개수를 늘려도 응답 없는 엣지를 더 기다릴 뿐이다).
 */
export function slowCycleText({ took, count, concurrency, intervalMs, failedCount = 0, failedMs = 0, suspectCount = 0, rejectedCount = 0, rejectedMs = 0, rejectedBy = null, rejectedAfterRetry = 0 }) {
  const head = `[collector] pull 주기 소요 ${Math.round(took / 1000)}초(엣지 ${count}곳 · 동시 ${concurrency}) — 주기 ${Math.round(intervalMs / 1000)}초의 절반을 넘었습니다.`;
  const workerMs = took * Math.min(concurrency, count);
  // v2.744(감사 EDGE-02): 엣지가 이유를 밝혀 거절한 실패(edgeReason)는 '응답 없음' 과 따로 말한다 — 조치가 다르다(주소·방화벽이 아니라
  //   그 엣지의 상태). 거절은 재시도하지 않아 보통 짧지만, 고RTT 로 그 시간이 워커의 절반을 넘으면 원인으로 말한다.
  const rej = rejectedCount > 0 ? ` ${rejectedNote(rejectedCount, rejectedMs, rejectedBy, rejectedAfterRetry)}` : '';
  // v2.744(회귀 검토 GC-R3): 실패 엣지 문구 — 셋째 분기와 같은 글자. 거절 우세 분기에도 싣는다(예전에는 그 분기에서 조용히 빠졌다).
  const failedNote = failedCount ? ` (이번 주기 실패 엣지 ${failedCount}곳 · 약 ${Math.round(failedMs / 1000)}초)` : '';
  // 실패 엣지가 쓴 워커 시간이 전체 워커 시간의 절반 이상이면 원인은 불통 엣지다.
  if (failedCount > 0 && failedMs * 2 >= workerMs) {
    return `${head} 원인: 응답하지 않은 엣지 ${failedCount}곳이 워커를 약 ${Math.round(failedMs / 1000)}초 점유했습니다(직전부터 실패 중 ${suspectCount}곳은 재시도 없이 1회만 · 순서 맨 뒤). 그 엣지의 주소·방화벽·서비스 상태를 확인하거나 비활성화하세요 — 동시 개수를 늘려도 응답 없는 엣지를 더 기다릴 뿐입니다.${rej}`;
  }
  if (rejectedCount > 0 && rejectedMs * 2 >= workerMs) return `${head} 원인:${rej}${failedNote}`;
  return `${head} COLLECTOR_PULL_CONCURRENCY 를 늘리거나 COLLECTOR_PULL_INTERVAL_MS 를 늘리세요.${failedNote}${rej}`;
}

/** v2.744(감사 EDGE-02): 거절 엣지 문구(순수) — 사유별 개수와 할 일. 모르는 사유 코드는 개수만 말한다(지어내지 않는다). */
function rejectedNote(count, ms, by, afterRetry = 0) {
  const entries = by && typeof by === 'object' ? Object.entries(by).filter(([, n]) => Number(n) > 0) : [];
  const what = entries.map(([code, n]) => `${Object.hasOwn(EDGE_REASON_TEXT, code) ? EDGE_REASON_TEXT[code] : code} ${n}곳`).join(' · ');
  const fixes = [...new Set(entries.map(([code]) => (Object.hasOwn(EDGE_REASON_FIX, code) ? EDGE_REASON_FIX[code] : '')).filter(Boolean))];
  // v2.744(회귀 검토 GC-R3): 거절 앞에 응답 없음·일시 오류 재시도가 있었으면 '응답이 없던 것이 아니라' 고 말하지 않는다(그 앞 시간은 실패로 셌다).
  const n = Number(afterRetry) > 0 ? Math.floor(Number(afterRetry)) : 0;
  const kind = n
    ? `엣지 쪽 상태 문제입니다(그중 ${n}곳은 거절 전에 응답 없음·일시 오류로 재시도했고 그 시간은 실패 엣지 시간으로 셌습니다 · 거절은 재시도하지 않고 다음 주기에 다시 당깁니다).`
    : '응답이 없던 것이 아니라 엣지 쪽 상태 문제입니다(재시도하지 않고 다음 주기에 다시 당깁니다).';
  return `엣지가 이유를 밝혀 거절한 곳 ${count}곳(${what || '사유 미상'} · 약 ${Math.round(ms / 1000)}초) — ${kind}${fixes.length ? ` ${fixes.join(' · ')}.` : ''}`;
}

export function startCollectorPuller() {
  if (config.collector.pullIntervalMs <= 0) { console.log('[collector] puller disabled'); return; }
  setTimeout(() => pullNow(), 5_000).unref?.();
  timer = setInterval(() => pullNow(), config.collector.pullIntervalMs);
  timer.unref?.();
  console.log(`[collector] puller started (every ${Math.round(config.collector.pullIntervalMs / 1000)}s)`);
}

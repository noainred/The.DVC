import crypto from 'node:crypto';
import { snapCacheSweep } from './util/snapCache.js'; // v2.617
import { config, loadVcenterConfig, secretsReady, clampIntervalMs } from './config.js';
import { withJob } from './perf/monitor.js'; // v2.498: 스톨 발생 시 '진행 중 작업' 표시(계측 전용)
import { generateSnapshot, generateSnapshotAsync } from './mock/generator.js';
import { collectFromVCenter, vcAuthGuard, isVcAuthError } from './vcenter/restClient.js';
import { describeError } from './util/errors.js';
import { authStopLogText, authStopView, placeWatch } from './util/authGuard.js';
import { vcAccessMoved } from './vcenter/registry.js';
import { latestPowerByHostName, latestPowerByServiceTag, allMeasuredPower, vcPowerKey, vcPowerSkipReason, vcPowerSkippedOf } from './idrac/service.js';
import { capturePowerEvidence, settlePowerEvidence } from './health/powerEvidence.js'; // v3.74.1: 서비스 점검 '전력 수집' 행의 판정 증거(값보다 먼저 찍는다)
import { unreadVcenterReasons } from './metrics/unreadVcenters.js'; // v2.733(C2-02): 지표 샘플러와 같은 판정(순수 leaf — sampler 는 store 를 import 해 여기서 쓸 수 없다)
import { filterMeasuredByMapping, loadPowerSettings } from './idrac/powerSettings.js';
import { applyFleetAssign } from './insights/fleetAssign.js';
import { getDb as getPowerDb } from './idrac/db.js';
import { loadRegistry as loadIdracRegistry } from './idrac/registry.js';
import { directPrepOwners } from './central/vcPrep.js';   // v3.111 전환 절차 나 2단계 — 준비 엣지(대조 하나)
import { buildHostIndex, resolveServerVcenter } from './idrac/attribution.js';
import { applyMutes } from './alarm-mutes.js';
import { getDataSource } from './runtime-settings.js';
import { buildIpamRows, buildIpamRowsAsync, ipamRevKey } from './ipam/ledger.js';
import { scanResultCount } from './ipam/scanStore.js'; // v2.731 A6-02: 원장 규모(동기/양보 경로 선택)
import { createYielder, nextLoopTurn } from './util/timeSlice.js';
import { syncLedger } from './ipam/db.js';
import { getInventory, pruneInventory, siteInventoryForVc } from './central/inventory.js';
import { isStopped } from './security/emergencyStop.js';
import { effectiveRequestTimeoutMs } from './vcenter/soapParse.js'; // v2.598 T2598-03 — 옛 저장값의 시한 상한
import { poolSettled } from './util/pool.js'; // v2.575 IMP-08 — 동시성 풀 단일 소스
import { collectVcenter, syncVcenterWorkers, stopVcenterWorkers, isWorkerFaultWithinGrace, isWorkerFault } from './collectWorker/vcenterDispatch.js'; // 수집 작업자(설계 multi-process 1단계) — 꺼져 있으면 예전 함수를 그대로 부른다

/**
 * 사이트 위임 vCenter가 이 시간 이상 push가 없으면 'stale'로 표시(데이터는 계속 서빙).
 * ⚠ v2.575 IMP-11: **export 한다** — `routes/api/portalCheck.js` 가 같은 값을 다시 읽고 있었고
 *   그 주석이 직접 "store.js 와 같은 env·같은 기본값" 이라 적고 있었다. 두 벌이면 한쪽만
 *   바꿨을 때 **인벤토리 점검 화면이 store 와 다른 기준으로 '낡음' 을 세면서도 오류가 없다**.
 */
export const SITE_STALE_MS = envPositive(process.env.SITE_INVENTORY_STALE_MS, 300_000);
import { pushAll } from './util/pushAll.js';
import { msOrNull } from './publicapi/time.js'; // v2.771(R6-F3-5): 엣지 staleSince 를 시각으로 좁힌다(순수 leaf)
import { createChangeLogger } from './util/logThrottle.js';
import { vmCfgStatus } from './vmcfg/cache.js'; // v2.697(B10)
import { hostCfgStatus, syncVcConfigCaches } from './hostcfg/cache.js'; // v2.699 · v2.720(S1-01) 삭제·접속처 변경 vCenter 의 구성 캐시 정리
import { contentionStatus } from './contention/cache.js'; // v2.706(C2·C3)
import { dsCfgStatus } from './dscfg/collect.js'; // v2.700
import { clusterCfgStatus } from './clustercfg/collect.js'; // v2.701
import { followSnapshot } from './svctree/follow.js';
import { envPositive } from './util/envNumber.js'; // v3.17.6: 양수 env 는 하나로(음수 · Infinity 를 통과시키지 않는다)
const ledgerWarnLog = createChangeLogger({ windowMs: 3_600_000, maxKeys: 4 }); // v2.603: 같은 동기화 실패 사유는 1시간에 1줄
// 수집 실패 시 마지막 정상 수집(lastGood)을 이월해 서빙하는 최대 시간(v2.279). 이 창 안에서는
// 일시 실패(고RTT 타임아웃 등)로 vCenter 인벤토리가 스냅샷에서 사라지지 않는다(호스트/VM 소실·
// ipam.db 대량 재기록·알람 전원 해소→재발송 방지). 이 창을 넘겨 계속 실패하면 진짜 장기 장애로
// 보고 unreachable 엔트리로 떨어뜨린다(낡은 데이터를 영원히 정상처럼 보여주지 않기 위함).
const LASTGOOD_HOLD_MS = envPositive(process.env.LASTGOOD_HOLD_MS, 21_600_000); // 기본 6시간 · 54회차: 식 기본값도 envPositive

// 매 폴링 주기의 동시 vCenter 수집 개수 상한(고RTT·다수 vCenter에서 CPU 스파이크 완화).
// 102회차 F6(재현): 예전 `Math.max(1, Number(env) || 8)` 은 Infinity 를 통과시켰고, util/pool.js workerCount 는 유한하지 않은 limit 을 1 로 읽어
//   COLLECT_CONCURRENCY=Infinity 면 vCenter 28곳을 **하나씩 차례로** 수집했다(동시성 최고 1 — 고RTT 법인이 주기를 그만큼 늘린다). 유한 양수만.
const COLLECT_CONCURRENCY = envPositive(process.env.COLLECT_CONCURRENCY, 8);

/**
 * Promise.allSettled과 같은 결과 배열([{status,value|reason}])을 돌려주되, 동시 실행을
 * `limit`개로 제한한다. 빈 슬롯이 나는 대로 다음 항목을 시작 → 28개가 한꺼번에 몰리지 않음.
 * v2.575 IMP-08: 구현은 `util/pool.js poolSettled` 하나다(같은 스캐폴드가 손으로 23벌이었고
 * 항목별 catch 유무가 갈려 있었다). 이 이름은 CLAUDE.md 가 불변조건으로 부르는 것이라 남긴다.
 */
const collectPool = poolSettled;

// IP 대장의 '내용' 지문. generatedAt 같은 비본질 변화는 제외하고 외부 DB에 반영할
// 실제 변동(IP·소유자·전원·관리상태 등)만 감지해 불필요한 SQLite 재기록을 막는다.
// ⚠ v2.590 RT-1: 예전에는 필드마다 문자 단위 JS 루프로 djb2 를 돌려 운영 규모(8천 행)에서 매 폴링(30초) 43ms+ 를
//   메인 스레드에서 썼다(내용이 그대로여도 — '변화 없음' 판정 비용이 매 틱 전량). 행 문자열을 만들어 네이티브 sha1 에
//   넣는다(실측 43.3ms → 13.3ms). 비교 대상 컬럼은 **그대로**다 — 줄이면 외부 ipam.db 가 stale 로 남는다(아래 주석).
const sigField = (v) => (v == null ? '' : String(v));
// db.js toRecord가 ipam.db에 쓰는 '모든' 식별/귀속/관리 컬럼을 지문에 포함한다(타임스탬프
// firstSeen/lastSeen/updatedAt만 제외). 이전엔 7개 필드만 해시해, label·owner·deviceType·
// vcenter·host·guestOS·os·cluster·scope·multiHomed 등만 바뀌면 재기록이 스킵되어 외부
// ipam.db가 stale로 남던 버그가 있었다.
const ledgerRowLine = (r) => [
  r.ip, r.ipNum, r.vcenterId, r.vcenterName, r.ownerType, r.serverType, r.ownerName,
  r.powerState, r.guestOS, r.osName, r.osVersion, r.hostName, r.cluster, r.scope,
  r.multiHomed ? 1 : 0, r.duplicate ? 1 : 0,
  r.discovery, r.reconcile, r.mgmtStatus, r.owner_, r.label, r.deviceType, r.usageStatus,
  r.appliedBy, r.rangePolicySpec,
].map(sigField).join('|') + ';';
export function ledgerSignature(rows) {
  const h = crypto.createHash('sha1');
  h.update(String(rows.length));
  for (const r of rows) h.update(ledgerRowLine(r));
  return h.digest('hex');
}
/**
 * v2.731(점검 A6-02): `ledgerSignature` 의 양보판 — 같은 줄을 같은 순서로 해시에 넣으므로 결과가 같다(테스트가 대조).
 * @returns {Promise<string|null>} null = 취소(더 새 동기화가 시작됐다)
 */
export async function ledgerSignatureAsync(rows, { sliceMs = 10, isCancelled = () => false } = {}) {
  const h = crypto.createHash('sha1');
  h.update(String(rows.length));
  const maybeYield = createYielder(sliceMs);
  for (let i = 0; i < rows.length; i++) {
    h.update(ledgerRowLine(rows[i]));
    if ((i & 1023) === 1023 && (await maybeYield()) && isCancelled()) return null;
  }
  return h.digest('hex');
}

/**
 * v2.619(PERF-1): IP 원장의 '입력' 지문 — `buildIpamRows(snap)`(무제한·전 vCenter) 가 행을 만들 때 읽는 값만 담는다.
 * 이 지문이 직전 **성공한** 동기화와 같으면 원장 재구성(`buildIpamRows` 운영 규모 약 27ms)·행 서명·행 객체 수천 개의
 * GC 를 건너뛴다. 결과(ipam.db 내용)는 예전과 같다 — 원장 행 서명(`ledgerSignature`)의 모든 열이 아래 입력의 순수 함수다:
 *  · 스냅샷: vCenter id·이름(표시명) · VM(vcenterId·name·powerState·guestOS·host·cluster·ipAddresses·ipAddress)
 *    · 호스트(name·vcenterId·powerState·version·cluster·mgmtIp — v2.744). 배열 순서도 넣는다(같은 IP 행의 순서가 서명에 들어간다).
 *  · 관리 입력: `ipamRevKey()`(무시/분류 설정·주석·스캔 결과와 이력·override·대역 정책 리비전).
 * 시각에 따라 바뀌는 행 값(예약 만료 `reservedExpired`)은 원장 서명에 원래 들어 있지 않다 — 그래서 예전에도 시각만으로는
 * 재기록되지 않았다(동작 불변). ⚠ 원장이 새 필드를 읽기 시작하면 **여기에도 더할 것**(`test/perf2619.test.js` 가 원장 서명의
 * 각 열이 이 지문을 바꾸는지 대조한다). 놓쳐도 `LEDGER_FULL_CHECK_MS` 마다 한 번은 전량 확인한다(안전망).
 */
export function ledgerInputSignature(snap, revKey = ipamRevKey()) {
  const h = crypto.createHash('sha1');
  const f = (v) => (v == null ? '' : String(v));
  h.update(`${revKey}#`);
  for (const vc of snap?.vcenters || []) h.update(`${f(vc?.id)}=${f(vc?.name)};`);
  h.update('#vm');
  const vms = snap?.vms || [];
  h.update(String(vms.length));
  for (const v of vms) {
    const ips = Array.isArray(v?.ipAddresses) ? v.ipAddresses.map(f).join(',') : '';
    h.update([v?.vcenterId, v?.name, v?.powerState, v?.guestOS, v?.host, v?.cluster, ips, v?.ipAddress].map(f).join('|') + ';');
  }
  h.update('#host');
  const hosts = snap?.hosts || [];
  h.update(String(hosts.length));
  // v2.744(감사 VC-01): 원장이 FQDN 호스트의 관리 IP(mgmtIp)를 읽기 시작했다 — 지문에도 넣는다(빠지면 관리 IP 변경이 ipam.db 에 늦게 반영된다).
  for (const x of hosts) h.update([x?.name, x?.vcenterId, x?.powerState, x?.version, x?.cluster, x?.mgmtIp].map(f).join('|') + ';');
  return h.digest('hex');
}
/*
 * v2.733(점검 3회차 C6-01): 스냅샷 객체 → 그 스냅샷의 원장 입력 지문(관리 리비전별 한 번). syncLedger 가 매 갱신 계산한 값을
 *   `/tools/ipam/subnets`(60초 폴링)가 다시 쓴다 — 서브넷 목록은 세대가 아니라 이 지문으로 기억한다(ipam/ledger.js listSubnets).
 *   스냅샷은 게시 뒤 바꾸지 않으므로 같은 객체·같은 리비전이면 값이 같다. WeakMap 이라 옛 세대 스냅샷과 함께 사라진다.
 */
const _inputSigOf = new WeakMap(); // snap -> { rev, sig }
export function ledgerInputSignatureOf(snap) {
  const rev = ipamRevKey();
  if (!snap || typeof snap !== 'object') return ledgerInputSignature(snap, rev);
  const hit = _inputSigOf.get(snap);
  if (hit && hit.rev === rev) return hit.sig;
  const sig = ledgerInputSignature(snap, rev);
  _inputSigOf.set(snap, { rev, sig });
  return sig;
}

// 입력 지문이 같아도 이 간격마다 한 번은 원장을 전량 다시 만들어 서명과 비교한다(지문이 모르는 입력이 생겼을 때의 안전망).
const LEDGER_FULL_CHECK_MS = clampIntervalMs(process.env.LEDGER_FULL_CHECK_MS, 10 * 60_000, 60_000);
/*
 * v2.731(점검 A6-02 — 재현): 원장 재구성(buildIpamRows)과 행 서명은 원장 행 수에 비례하는 **동기** 작업이고 store.refresh 안에서
 *   돈다 — 스캔 결과 5만 IP 면 365~437ms, 20만이면 2~2.9초 동안 포탈 전체가 멈췄다(엣지 보고가 내용을 바꿀 때마다 + 10분 전량 확인).
 *   원장 항목(VM + 호스트 + 스캔 결과)이 이 수 이상이면 양보판(buildIpamRowsAsync · ledgerSignatureAsync — 결과는 동기판과 같다)으로
 *   만들고, 그보다 작으면 예전처럼 동기다(수 ms — 기억 갱신이 호출 안에서 끝나는 예전 동작 그대로).
 *   양보판은 더 새 호출(seq)이 시작되면 멈추고, 계산 도중 관리 입력(설정·주석·스캔·override·정책)이 바뀌면 결과를 버린다(섞인 원장을
 *   쓰지 않는다 — 입력 지문이 달라졌으므로 다음 주기가 다시 만든다). 쓰기·기억 규칙(v2.619·v2.620)은 두 경로가 `_commitLedger` 하나를 쓴다.
 */
let _ledgerAsyncMin = 2_000;
const LEDGER_CHANGED_STREAK_MAX = 3; // 양보 경로가 입력 변경으로 연달아 이만큼 버려지면 다음 한 번은 동기로 만든다
/** 테스트 전용 — 양보 경로로 가는 원장 규모의 하한을 바꾼다(인자 없이 부르면 기본값). */
export function _setLedgerAsyncMinForTest(n) { _ledgerAsyncMin = Number.isFinite(n) && n >= 0 ? n : 2_000; }

// 등록된 iDRAC 서버 수(OME 자동발견 엔트리 제외). best-effort.
function idracRegisteredCount() {
  try { return loadIdracRegistry().filter((s) => s.type !== 'ome').length; } catch { return 0; }
}

/**
 * Overlay real iDRAC power (Watts) onto hosts by matching the ESXi host name to
 * a registered Dell server. When matched, the measured value takes precedence
 * over any mock/SOAP estimate and is flagged with powerSource='idrac'.
 */
// vCenter 호스트 전력 시계열 적재(throttled prune 포함). 설정 off면 건너뜀.
let _vcPersistTicks = 0;
// v2.733(점검 3회차 C2-02): skip = { unread, hostReadable } — 읽지 못한 vCenter(LASTGOOD 이월·낡은 위임·점검중)·끊긴 호스트의
//   powerWatts 는 몇 시간 전 값이다. ts=now 로 적재하면 장애 구간이 그 값의 평탄선으로 전력 DB·power_hourly 에 남는다
//   (v2.620 SRV2620-03 지표 샘플러와 같은 판정 — idrac/service.js vcPowerSkipReason). 결측은 결측으로 남긴다.
async function persistVcenterPower(snap, skip = {}) {
  try {
    if (loadPowerSettings().includeVcenterPower === false) return;
    const ts = Date.now();
    const samples = [];
    for (const h of (snap.hosts || [])) {
      const w = Number(h.powerWatts);
      if (!Number.isFinite(w) || w <= 0) continue;
      if (h.powerSource === 'idrac') continue; // iDRAC 전용 소스가 별도 저장하므로 제외
      if (vcPowerSkipReason(h, skip)) continue;
      samples.push({ serverId: vcPowerKey(h.vcenterId, h.name), watts: Math.round(w), ts });
    }
    if (!samples.length) return;
    const db = await getPowerDb();
    // v3.80 2차: 쓰기 차례를 기다리는 비동기판(idrac/db.js insertManyAsync — 워커가 WAL 을 다시 시작하는 동안 주 스레드가 fsync 를 치르지 않게).
    if (db.insertManyAsync) await db.insertManyAsync(samples); else if (db.insertMany) db.insertMany(samples);
    // 보존기간 prune은 매 폴이 아니라 가끔(약 10주기)만 — DELETE 스캔 비용 절감.
    if (config.idrac.retentionDays > 0 && (++_vcPersistTicks % 10 === 0)) {
      // v2.453: db.prune 은 청크 삭제라 **비동기**다 — await 를 빼면 부동 프로미스가 되어
      // 실패가 unhandledRejection 으로 새고 다음 주기와 겹쳐 돌 수 있다.
      // v2.590 P15: 원본(raw)과 롤업의 보존을 idrac/poller 와 같은 두 인자로 나눈다 — 인자 하나로 부르면 원본도
      // retentionDays 까지 남아, iDRAC 을 전부 엣지에 위임한 중앙에서는 IDRAC_RAW_RETENTION_DAYS 가 집행되지 않았다
      // (idrac/poller 는 서버가 0대면 prune 전에 return 한다).
      const keep = config.idrac.retentionDays;
      const raw = config.idrac.rawRetentionDays > 0 ? Math.min(config.idrac.rawRetentionDays, keep) : keep;
      try { await db.prune(ts - raw * 86_400_000, ts - keep * 86_400_000); }
      catch (e) { console.warn(`[store] 전력 prune 실패: ${e.message}`); }
    }
  } catch { /* best effort — 전력 적재 실패는 수집을 막지 않음 */ }
}

export async function overlayIdracPower(snap) {
  try {
    // v2.733(C2-02): 적재·합산에서 뺄 vCenter 추정 전력의 판정 입력 — 지표 샘플러와 같은 vCenter 판정 + 사용률과 같은 호스트 판정.
    const vcSkip = { unread: unreadVcenterReasons(snap), hostReadable: usageReadable };
    const byName = await latestPowerByHostName();
    const byTag = await latestPowerByServiceTag();
    for (const h of snap.hosts) {
      // 1) 호스트명 일치, 2) 서비스태그 일치(이름이 달라도 Dell 서버 전력 귀속).
      const m = byName.get(String(h.name || '').trim().toLowerCase())
        || byTag.get(String(h.serviceTag || '').trim().toLowerCase());
      // iDRAC 실측을 호스트 '주' 전력(powerWatts)에 덮어쓰지 않는다 — 호스트 전력은 vCenter 추정 유지.
      // iDRAC 값은 참조용으로만 병기(호스트 상세 'iDRAC 실측' 표기 + iDRAC 서버 등록 메뉴에서 별도 집계).
      if (m) { h.powerWattsIdrac = m.watts; h.idracBacked = true; }
    }

    // vCenter PerformanceManager로 수집한 ESXi 호스트 전력을 시계열 DB에 적재(대시보드 24h 피크/평균·추세용).
    // iDRAC으로 이미 덮어쓴 호스트(powerSource='idrac')는 제외(중복 저장 방지). 트랜잭션 배치로 비차단.
    await persistVcenterPower(snap, vcSkip);

    // 전체 측정 전력(iDRAC/OME/원격/vCenter, 매핑 무관)을 vCenter별로 귀속 — Overview 총합·per-vCenter 롤업의 근거.
    // 우선순위: 서버에 명시 지정된 vcenterId → 호스트명 → 서비스태그 → (미매핑).
    // 설정 시 vCenter 미매핑(귀속 안 됨) 측정 전력을 총합/보고/롤업에서 제외.
    // vcenterFirst: 매칭된 Dell 호스트는 vCenter 추정 전력으로, iDRAC은 베어메탈만 — 호스트 전력에 iDRAC을 섞지 않는다.
    // v3.74.1: physical = 물리 출처(iDRAC · OME · 원격)끼리만 중복 제거한 현재 전력 대수 { idrac, ome, remote } — 서비스 점검 '전력 수집' 행의 판정 근거.
    //   아래 servers(관제 콘솔 '전력 보고 N대')는 vCenter 추정 호스트를 먼저 넣어 물리 대수를 가리므로 그 행이 쓰면 iDRAC/OME 가 0대여도 '정상' 이 된다(반증 2회차 F1).
    //   매핑 필터(filterMeasuredByMapping) 밖의 수다 — '값이 들어오는가' 를 보는 것이지 귀속이 아니다.
    //   v3.74.1(반증 4회차 재설계): 판정 증거(기대 출처 — 폴러 · 수집기가 이 기동에서 시도한 대상 · 전력을 보내던 수집기)는 **값을 읽기 전에** 찍는다
    //   (health/powerEvidence.js — 같은 시점 규칙). 증거 수집이 던져도 전력 집계는 계속한다(evidence 만 null → 그 행은 '모름').
    let evidence = null;
    try { evidence = capturePowerEvidence(); } catch (e) { console.warn(`[store] 전력 판정 증거 수집 실패: ${e?.message || e}`); }
    const physOut = {};
    const measured = filterMeasuredByMapping(applyFleetAssign(await allMeasuredPower({ hosts: snap.hosts, vcenterFirst: true, ...vcSkip, physicalOut: physOut })), snap);
    const physical = { idrac: physOut.idrac, ome: physOut.ome, remote: physOut.remote };   // 수집기별 수(remoteFresh)는 스냅샷에 싣지 않는다(id 가 들어 있다)
    try { evidence = evidence ? settlePowerEvidence(evidence, physOut.remoteFresh) : null; } catch (e) { evidence = null; console.warn(`[store] 전력 판정 증거 셈 실패: ${e?.message || e}`); }
    const idx = buildHostIndex(snap.hosts);
    const validVcIds = new Set(snap.vcenters.map((v) => v.id));
    const byVc = new Map();
    const countByVc = new Map(); // v2.583: 범위 계정 KPI 용(vCenter 별 보고 서버 수 — scopedRollups)
    let totalW = 0, count = 0, vcEst = 0;
    for (const mm of measured) {
      const w = Number(mm.watts);
      if (!Number.isFinite(w)) continue;
      count++; totalW += w;
      if (mm.source === 'vcenter') vcEst++;
      const hit = resolveServerVcenter(mm, idx, validVcIds);
      const vcId = hit ? hit.vcenterId : '(미매핑)';
      byVc.set(vcId, (byVc.get(vcId) || 0) + w);
      countByVc.set(vcId, (countByVc.get(vcId) || 0) + 1);
    }
    snap.measuredPower = { totalWatts: Math.round(totalW), servers: count, byVc: Object.fromEntries(byVc), countByVc: Object.fromEntries(countByVc), physical, evidence, vcenterEstimated: vcEst,
      vcPowerSkipped: loadPowerSettings().includeVcenterPower === false ? null : vcPowerSkippedOf(snap.hosts, vcSkip) }; // v2.733(C2-02): 합산에서 뺀 vCenter 추정 전력(대수·사유)
  } catch { /* power overlay is best-effort */ }
  return snap;
}

/** Drop alarms matching user-defined mute rules ("ignore this kind"). */
function applyAlarmMutes(snap) {
  try { snap.alarms = applyMutes(snap.alarms); } catch { /* best effort */ }
  return snap;
}

/**
 * In-memory aggregated store. Holds the most recent global snapshot and
 * refreshes it on an interval. The API reads exclusively from here so HTTP
 * requests never block on slow/unreachable vCenters.
 */
/**
 * v2.611(감사 AUTHZ2611-05): location.region 은 **인가 입력**이다 — 지역 범위 계정 판정(auth/scope.js)이 스냅샷의 region 을 본다.
 * 등록부(vc.location.region)에 값이 있으면 그것이 이기고, 도시·좌표 같은 표시값은 받은 값 그대로 둔다(v2.600 RECENT2600-01).
 * 받은 location 이 객체가 아니거나 등록부 region 이 비었으면 받은 값을 그대로 돌려준다.
 */
export function withRegistryRegion(loc, vc) {
  const regRegion = vc && vc.location && typeof vc.location === 'object' ? vc.location.region : undefined;
  if (!loc || typeof loc !== 'object' || Array.isArray(loc) || regRegion == null || regRegion === '') return loc;
  return loc.region === regRegion ? loc : { ...loc, region: regRegion };
}
/** 89회차 F1: 캐시된 vCenter 항목(직접 수집 정상 · lastGood)에 등록부 region 을 입힌다 — 같으면 그 객체 그대로(캐시 객체는 바꾸지 않는다). */
export function withRegistryVcenter(cachedVc, vc) {
  if (!cachedVc || typeof cachedVc !== 'object') return cachedVc;
  const loc = withRegistryRegion(cachedVc.location ?? vc?.location, vc);
  return loc === cachedVc.location ? cachedVc : { ...cachedVc, location: loc };
}

class Store {
  constructor() {
    this.snapshot = emptySnapshot();
    this._bootSnapshot = this.snapshot;   // v3.42.0: 기동 때의 빈 스냅샷(병합 · 골격이 바꾸기 전) — beforeFirstCollection 이 정체성으로 본다
    this.lastError = null;
    this.timer = null;
    this.vcCache = new Map(); // vcId -> { ok, data } | { ok:false, vc, err, at }
    this.vcLast = new Map();  // vcId -> last collection attempt (ms)
  }

  /**
   * 스냅샷 갱신. opts:
   *  - scheduled: 타이머 틱 — 이전 수집이 진행 중이면 건너뜀(중첩→CPU 누적 악화 방지).
   *  - (기본, 뮤테이션 콜러): 진행 중이면 완료를 기다렸다가 1회 더 실행 — 'vCenter 저장 시 즉시
   *    재수집' 같은 계약이 폴링과 겹쳐도 조용히 유실되지 않는다. 폭주 시 대기 1회로 병합(coalesce).
   *  - collectAll: due(주기) 필터를 무시하고 활성 vCenter 전부 수집 — 'GPU 지금 수집' 등
   *    명시적 수동 수집용(방금 폴링된 vCenter도 다시 수집해 강제 플래그가 소비되게 한다).
   */
  async refresh(opts = {}) {
    const scheduled = !!opts.scheduled;
    const force = opts.force != null ? !!opts.force : !scheduled;
    if (opts.collectAll) this._collectAllPending = true;
    if (this._refreshing) {
      if (!force) return undefined;
      if (!this._forcePending) {
        this._forcePending = (async () => {
          try { await this._inflight; } catch { /* */ }
          this._forcePending = null;
          return this.refresh({ force: true });
        })();
      }
      return this._forcePending;
    }
    const collectAll = this._collectAllPending === true;
    this._collectAllPending = false;
    this._refreshing = true;
    // v2.498: 이벤트 루프 정체가 관측되면 '그때 무엇이 돌던 중' 을 hang 기록에 남긴다(계측만, 동작 무변).
    this._inflight = withJob('store.refresh', () => this._refreshBody(collectAll));
    try { await this._inflight; } finally { this._refreshing = false; this._inflight = null; }
    return undefined;
  }

  /**
   * 등록부의 저장 함수를 지나지 않고 목록이 바뀐 것(수집 전용 프로세스의 배정 · 파일을 손으로 고침)도 접속처를 고친 것으로 본다 — 주기마다 직전 목록과 견줘 정지를 한 번 푼다
   *   (util/authGuard.js placeWatch). 이 포탈의 저장이 이미 푼 것을 다시 불러도 두 번 풀리지 않는다(그 뒤의 기록은 지금 접속처의 것이다). 비밀은 들고 있지 않는다.
   */
  _noteVcPlaces(vcenters) {
    (this._watchVcPlaces ||= placeWatch(vcAuthGuard, vcAccessMoved, ['host', 'username']))(vcenters);
  }

  async _refreshBody(collectAll = false) {
    try {
      // 긴급중단(2인 승인) 활성 시 모든 수집 정지 — 마지막 스냅샷은 그대로 유지.
      if (isStopped()) return;
      const dataSource = getDataSource();
      if (dataSource === 'mock') {
        // 목 데이터 모드에서는 vCenter 를 수집하지 않는다 — 떠 있던 수집 작업자를 내린다(점검 S-I6: 이 분기가 작업자 맞추기보다 앞이라 운영 중에 목으로 바꾸면 작업자가 남았다).
        await stopVcenterWorkers('목 데이터 모드 — vCenter 를 수집하지 않습니다').catch(() => {});
        // v3.80(2026-12-04 프로파일 — 데모 갱신이 다른 동기 작업과 이어져 201ms 멈춤): 합성(generateSnapshot — VM 5,991대 87~160ms 실측) ·
        //   전력 덧씌우기 · 롤업은 각각 동기 덩어리다 — 사이에 루프 한 바퀴를 넘긴다(데모 전용 경로 · 결과는 같다).
        // v3.80: 합성 자체도 vCenter 사이에서 양보한다(generateSnapshotAsync — 같은 코어 · 단독 실측 100~190ms).
        const gen = await generateSnapshotAsync();
        await nextLoopTurn();
        const withPower = await overlayIdracPower(gen);
        await nextLoopTurn();
        this.snapshot = withRollups(applyAlarmMutes(withPower));
        this._merged = true;
        this.syncLedger();
        followSnapshot(this.snapshot);
        return;
      }

      const vcCfg = loadVcenterConfig();
      // 118회차: 등록부를 **못 읽었고 마지막으로 읽은 목록도 없으면**(기동 때부터 읽기 오류 — EACCES · EIO) 'vCenter 0개' 가 아니라 모른다 — 이 주기를 건너뛴다.
      //   빈 목록으로 돌면 아래가 구성 캐시 · 수집 캐시(lastGood) · 위임 인벤토리(디스크 — pruneInventory)를 지우고 빈 스냅샷으로 원장 · 알림을 다시 쓴다.
      //   읽히면 다음 주기부터 그대로 이어 간다. 마지막으로 읽은 목록이 있으면 loadVcenterConfig 가 그 목록을 준다(이 분기로 오지 않는다).
      if (vcCfg.readError && !vcCfg.file) {
        if (!this._vcRegUnreadWarned) { this._vcRegUnreadWarned = true; console.warn(`[collect] vCenter 등록부(vcenters.json)를 읽지 못해(${vcCfg.readError}) 수집 주기를 건너뜁니다 — 등록 0개로 보지 않습니다(캐시 · 위임 인벤토리를 지우지 않음). 파일 권한 · 소유자 · 디스크를 확인하세요`); }
        // 121회차(118회차 반증 R6 — 재현): 건너뛴 사실이 콘솔 한 줄뿐이었다 — 기동 때부터 못 읽으면 스냅샷이 비어 있어 storeStatus(중앙의 '빈 인벤토리' 진단)가
        //   `registered: 0 · lastError: null` 로 '이 엣지에 등록된 vCenter 가 없습니다'(등록하라는 틀린 조치)라고만 말했다. 사유를 lastError 에 남긴다(다음 병합이 지운다).
        this.lastError = `vCenter 등록부(vcenters.json)를 읽지 못해(읽기 오류 ${vcCfg.readError}) 수집 주기를 건너뛰고 있습니다 — 등록된 vCenter 가 없는 것이 아닙니다(파일 권한 · 소유자 · 디스크 확인)`;
        return;
      }
      this._vcRegUnreadWarned = false;
      const { vcenters } = vcCfg;
      // v2.721(감사 S1-01·R1-04): 구성 캐시 6종 정리는 수집 '전' 에 한다. 수집 뒤에 하면 접속처(host)를 바꾼 첫 주기에
      //   soapClient 가 아직 남은 옛 vCenter 의 같은 moref 구성·태그·경합 값을 새 스냅샷에 싣고, 그 값이 다음 수집까지(실패면
      //   lastGood 으로 더 오래) 지금 값처럼 서빙된다(오류 없이 틀린 값). 삭제된 vCenter 의 항목 정리도 여기서 함께 한다.
      syncVcConfigCaches(vcenters);
      this._noteVcPlaces(vcenters);
      // v2.675: 첫 병합 전에는 등록부만으로 '첫 수집 중' 골격을 먼저 게시한다(publishSkeleton 머리말).
      if (!this._merged) this.publishSkeleton(vcenters, dataSource);
      const now = Date.now();
      const globalMs = config.pollIntervalMs;

      // Collect only the vCenters whose own interval has elapsed (or never
      // collected). High-RTT sites can use a longer pollIntervalSec so they
      // don't get re-polled every base tick; disabled ones are skipped.
      const due = vcenters.filter((vc) => {
        if (vc.enabled === false) return false;
        if (vc.maintenance) return false; // 점검중: 수집 일시 중단(연결 실패로 잡지 않음)
        if (vc.collectMode === 'site') return false; // 사이트 위임: 중앙은 직접 폴링하지 않음
        if (collectAll) return true; // 수동 '지금 수집': 주기 무시하고 전부(동시성 제한은 유지)
        // v2.590(감사 F1): 자격증명 거부로 멈춘 vCenter 는 **주기 수집에서만** 건너뛴다 — 30초마다 같은
        // 계정으로 다시 로그인하면 SSO/AD 계정이 잠긴다. 비밀번호를 고치면(credHash 변경) authStopFor 가
        // 스스로 기록을 지워 이번 주기부터 재개하고, 수동 '지금 수집'(collectAll)은 위에서 이미 통과했다.
        if (vcAuthGuard.authStopFor(vc)) return false;
        const last = this.vcLast.get(vc.id) || 0;
        const intervalMs = vc.pollIntervalSec > 0 ? vc.pollIntervalSec * 1000 : globalMs;
        return now - last >= intervalMs - 500;
      });
      // 성능: 28개 vCenter를 한꺼번에 수집하면 매 주기 SOAP 파싱이 몰려 CPU가 순간 100%를
      // 찍고 UI가 끊긴다. 동시 수집을 제한(기본 8)해 같은 작업을 평탄하게 흘려보낸다.
      // 느린 1곳은 per-vCenter 타임아웃으로 격리되고, 나머지는 빈 슬롯이 나는 대로 진행.
      // per-vCenter '전체' 데드라인(v2.287, 확정 버그 #9). SOAP 타임아웃은 '건별'(soapClient.js)이라
      // 한 vCenter 수집이 login→view→retrieve→GPU 청크 N회→ext/lic→logout 로 9회+ 직렬 왕복하면
      // 그 합이 데드라인 없이 수 분까지 늘어난다. collectPool 은 전부 끝나야 스냅샷을 재구성하므로,
      // 느린 1곳이 이미 끝난 27곳의 신규 데이터 게시까지 막고 재진입 가드로 폴 주기가 늘어졌다.
      // vCenter 하나를 max(건별타임아웃×3, 90초)로 감싸 초과 시 실패로 떨어뜨린다(#2 lastGood 이월로
      // 인벤토리는 유지). '느린 1개가 전체 폴링을 막지 않게' 라는 CLAUDE.md 불변조건을 합산 경로에 적용.
      // 수집 작업자(설계 docs/design/multi-process 1단계 — 기본 꺼짐): 켜져 있으면 vCenter 하나를 수집하는 함수만 '작업자에게 맡기기' 로 바뀐다.
      //   주기 판정 · 시한 · 인증 멈춤 · 마지막 정상값 유지 · 아래 합치기는 그대로 이 프로세스가 한다. 꺼졌으면 작업자가 끝난 것을 기다린 뒤 직접 수집한다(겹치지 않게).
      await syncVcenterWorkers(vcenters, { weightOf: (id) => { const c = this.vcCache.get(id); return (c?.ok ? c.data : c?.lastGood)?.vms?.length || 1; } })
        .catch((e) => console.warn(`[collect] 수집 작업자 맞추기 실패 — 이번 주기는 직전 배정 그대로 수집합니다: ${String(e?.message || e).slice(0, 200)}`));
      const withDeadline = (vc) => collectWithDeadline(vc, vcDeadlineMs(vc), collectVcenter);
      const results = await collectPool(due, COLLECT_CONCURRENCY, (vc) => withDeadline(vc));
      results.forEach((r, i) => {
        const vc = due[i];
        this.vcLast.set(vc.id, Date.now());
        if (r.status === 'fulfilled') {
          // v2.771(점검 R6-F3-3): VM GPU 장치 조회가 실패한 스냅샷(vcenter.vmGpuUnknown)은 직전 스냅샷의 vm.gpu 를 이월한다.
          const prevC = this.vcCache.get(vc.id);
          carryVmGpu(r.value, prevC?.ok ? prevC.data : prevC?.lastGood);
          this.vcCache.set(vc.id, { ok: true, data: r.value, at: Date.now(), from: vc.host });
          vcAuthGuard.clearAuthStop(vc.id, { dev: vc }); // 다시 로그인됐다 — 정지 기록 해제(수동 실행으로 확인한 경우 포함)
        } else if (isWorkerFaultWithinGrace(r.reason)) {
          // 수집 작업자 장애(다시 뜨는 중 · 일 도중 끝남)로 이 주기를 수집하지 못했다 — **vCenter 의 장애가 아니다**(점검 P-D1). '연결 실패' 로 적으면 연결 불가 집계와
          //   'vCenter 수집 실패(위험)' 알림에 들어가 틀린 말이 된다. 직전 값을 두되 **'오래됨' 으로 표시한다**(workerFaultAt — 아래 병합이 stale · staleBy 를 싣는다):
          //   표지 없이 두면 지난 값이 '지금 값' 으로 서빙되고 샘플러가 지금 시각으로 다시 적재했다(재점검 동등성 N3 — '오래됨은 정상에 넣지 않는다' 규약과 반대).
          //   다음 시도를 그 vCenter 의 주기만큼 미루지 않는다(vcLast 를 되돌린다 — 작업자는 몇 초 안에 다시 뜬다 · 고지연 vCenter 의 긴 주기 × 2 까지 낡지 않게).
          //   유예(collectWorker WORKER_FAULT_GRACE_MS)를 넘기면 이 분기로 오지 않고 아래 실패 처리로 간다(연결 불가 · 알림 — 그때의 문구는 작업자 장애임을 말한다).
          console.warn(`[collect] ${vc.id} (${vc.name}) 수집 작업자 장애로 이번 주기를 수집하지 못했습니다(직전 값을 '오래됨' 으로 유지합니다 — vCenter 연결 실패가 아닙니다): ${String(r.reason?.message || r.reason).slice(0, 200)}`);
          const prevF = this.vcCache.get(vc.id);
          if (prevF?.ok && !prevF.workerFaultAt) this.vcCache.set(vc.id, { ...prevF, workerFaultAt: Date.now() });
          this.vcLast.delete(vc.id);
        } else {
          const d0 = describeError(r.reason);
          // 작업자 쪽 장애(다시 뜨는 중 · 일 도중 끝남 · 포탈이 인증서 물음에 답하지 못함)면 code 를 WORKER_* 로 — 알림 제목 · 화면이 'vCenter 에 닿지 못했다' 로 읽지 않게.
          const byWorker = isWorkerFault(r.reason);
          const d = byWorker && !String(d0.code || '').startsWith('WORKER_') ? { ...d0, code: 'WORKER_VERDICT_UNANSWERED' } : d0;
          // 유예를 넘긴 수집 작업자 장애 — vCenter 에 닿지 못한 것이 아니므로 '연결 실패' 라 적지 않는다(로그 분석이 그 줄을 'vCenter 연결 테스트로 재현' 으로 안내한다 — 재점검 N4).
          if (byWorker) console.error(`[collect] ${vc.id} (${vc.name}) 수집 작업자 장애가 이어져 수집하지 못하고 있습니다: ${d.message} — 설정 › 수집 작업자에서 작업자 상태를 확인하세요`);
          else console.error(`[collect] ${vc.id} (${vc.name}) 연결 실패: ${d.message}${d.hint ? ` — ${d.hint}` : ''}`);
          // v2.590(감사 F1): 자격증명 거부면 주기 수집을 멈춘다(재시도해도 결과가 같고 계정만 잠근다).
          // 조용히 멈추지 않는다 — 아래 병합 단계가 `authStopped` 를 vCenter 항목에 실어 화면이 말한다.
          if (isVcAuthError(r.reason)) {
            const rec = vcAuthGuard.markAuthStopped(vc.id, vc, d.message);
            console.warn(`[collect] ${vc.id} (${vc.name}) ${authStopLogText(rec)}`);
          }
          // ⚠ 회귀 방지(v2.279): 실패 시 마지막 정상 데이터를 폐기하지 말고 lastGood 으로 이월한다.
          // 과거에는 {ok:false} 로 덮어써 그 vCenter 인벤토리가 스냅샷에서 통째로 사라졌고(호스트/VM
          // 수백 개 소실 플랩), 외부 공유 ipam.db 가 DELETE+INSERT 로 대량 재기록되며, 파생 알람이
          // 전부 '해소' 처리됐다가 복구 시 쿨다운을 무시하고 재발송됐다. restClient.js 주석의
          // '상위(store)가 마지막 정상 캐시를 유지한다'는 계약을 여기서 실제로 이행한다.
          const prev = this.vcCache.get(vc.id);
          const lastGood = prev?.ok ? prev.data : prev?.lastGood;
          const lastGoodAt = prev?.ok ? prev.at : prev?.lastGoodAt;
          this.vcCache.set(vc.id, { ok: false, vc, err: d, at: Date.now(), lastGood, lastGoodAt, from: prev?.from });
        }
      });
      // Drop cache entries for vCenters that were removed from the registry.
      const ids = new Set(vcenters.map((v) => v.id));
      for (const id of [...this.vcCache.keys()]) if (!ids.has(id)) this.vcCache.delete(id);
      for (const id of [...this.vcLast.keys()]) if (!ids.has(id)) this.vcLast.delete(id); // 마지막 수집시각 맵도 동기화
      // v3.111: 중앙 직접 수집 vCenter 의 엣지 인벤토리는 전환 준비 엣지(대조 '양쪽 등록 — 전환 준비')의 것만 남긴다 — 화면에는 싣지 않는다(아래 site 분기만 엣지 자료).
      { const directOwner = directPrepOwners(vcenters, Date.now());
        pruneInventory(ids, { directOwner }); } // 위임 인벤토리 캐시도 동기화
      // (구성 캐시 6종 정리는 수집 전에 한다 — 위 v2.721 S1-01·R1-04)

      // Rebuild the merged snapshot from cache every tick (cheap), so non-due
      // vCenters keep serving their last-known data instead of disappearing.
      const merged = emptySnapshot();
      merged.source = dataSource;
      // auto 모드 폴백: 도달 불가 vCenter가 실제로 생겼을 때만 목 데이터를 1회 생성(지연).
      const isAuto = dataSource === 'auto';
      let mockSnap = null;
      const getMock = () => (mockSnap ||= generateSnapshot());
      const from = new Map();   // vCenter → 지금 싣는 자료를 **받아 온 주소**(엣지가 올린 것은 받은 때의 등록 주소). 등록 주소를 고치면 다음 수집 · 보고가 올 때까지 자료는 앞 주소의 것이다
      for (const vc of vcenters) {
        if (vc.enabled === false) {
          merged.vcenters.push({ id: vc.id, name: vc.name, location: vc.location, status: 'disabled' });
          continue;
        }
        // 점검중: 수집 중단. 직전 수집 데이터가 있으면 유지(숫자 사라지지 않게)하되 상태는 '점검중'.
        if (vc.maintenance) {
          // 실제 OS 점검 33 · 35회차(재현): 위임(site) vCenter 의 vcCache 는 갱신되지 않는다(직접 수집 대상에서 빠진다) — 직접 수집하던 때 남은 몇 주 전 캐시를
          //   stale 표지 없이 '지금 값' 으로 싣지 않는다. 위임 vCenter 는 캐시가 없는 것과 같은 최소 항목이 된다(이 분기의 예전 모양 — 공용 소비처가 '점검중 = 수집 중단' 으로 읽는 모양).
          //   ⚠ 33회차에 최소 항목에 collectSource:'site' 를 붙였다가(정기 보고 신선도 · 파트 장애 귀속), 34회차에 엣지 인벤토리를 싣고 status 만 덧씌웠다가(공개 API · 내보내기 ·
          //   정기 보고가 방금 받은 값을 '수집 중단 · 시각 모름' 으로 말함) 둘 다 되돌렸다(35회차). 공용 스냅샷의 모양을 한 화면 때문에 바꾸지 말 것.
          const c = vc.collectMode === 'site' ? null : this.vcCache.get(vc.id);
          // v2.771(점검 R6-F3-4): 수집 실패로 lastGood 을 이월하던 vCenter(장애라서 점검중으로 돌리는 흔한 순서)도 그 값을 유지한다.
          //   예전에는 c.ok 일 때만 실어 점검 전환 순간 호스트·VM 이 스냅샷에서 사라졌다(v2.279 가 막은 소실 플랩 — ipam.db 재기록·합계 하락).
          //   lastGood 은 실패 분기와 같은 보존 창(LASTGOOD_HOLD_MS)을 따르고 stale·staleSince 를 함께 싣는다(낡은 값임을 숨기지 않는다).
          const lgOk = !!c && !c.ok && !!c.lastGood?.vcenter && (Date.now() - (c.lastGoodAt || 0)) <= LASTGOOD_HOLD_MS;
          const s = c?.ok ? c.data : lgOk ? c.lastGood : null;
          if (s) {
            from.set(String(vc.id), c.from);
            // v2.611(감사 AUTHZ2611-05 잔여): 점검중 분기도 캐시 스냅샷의 region 이 아니라 등록부 region 이 이긴다(범위 판정 입력).
            merged.vcenters.push({ ...s.vcenter, location: withRegistryRegion(s.vcenter?.location ?? vc.location, vc), status: 'maintenance', maintenance: true, ...(lgOk ? { stale: true, staleSince: c.lastGoodAt } : {}) });
            pushAll(merged.hosts, s.hosts);
            pushAll(merged.vms, s.vms);
            pushAll(merged.datastores, s.datastores);
            pushAll(merged.networks, s.networks);
            pushAll(merged.alarms, s.alarms);
          } else {
            merged.vcenters.push({ id: vc.id, name: vc.name, location: vc.location, status: 'maintenance', maintenance: true });
          }
          continue;
        }
        // 사이트 위임 vCenter: 현장 서버가 push한 인벤토리를 병합(중앙 폴링 없음).
        if (vc.collectMode === 'site') {
          // v3.109(반증 1): 법인 관리 항목은 담당 엣지(corpAgent)가 올린 자료만 싣는다(central/inventory.js siteInventoryForVc).
          const { inv, corpMismatch } = siteInventoryForVc(vc);
          const siteVc = inv?.data?.vcenter;
          if (siteVc && typeof siteVc === 'object' && !Array.isArray(siteVc)) {
            const s = inv.data; if (inv.from) from.set(String(vc.id), inv.from);
            // v2.771(점검 R6-F3-5): stale 은 push 신선도 **또는** 엣지가 붙인 stale(엣지 자신의 lastGood 이월)이다 — 예전에는 push 신선도로
            //   덮어 엣지가 6시간 묵은 lastGood 을 보내도 stale:false 였다. 엣지 표지는 edgeStale 로 따로 남기고, 엣지 staleSince 는
            //   시각으로 좁혀 수신 시각으로 자른다(엣지 시각은 수신 시각을 넘지 못한다 — 엣지 정제 규약).
            const pushStale = Date.now() - inv.at > SITE_STALE_MS;
            const edgeStale = siteVc.stale === true;
            const edgeSince0 = msOrNull(siteVc.staleSince);
            const edgeSince = edgeSince0 != null && edgeSince0 > 0 ? Math.min(edgeSince0, inv.at) : null;
            const stale = pushStale || edgeStale;
            // v2.600(감사 RECENT2600-01) 2차 방어: 엣지가 보낸 location 이 객체가 아니면(v2.599 수신이 null 로 만든 옛 push 포함)
            //   등록부의 위치로 채운다 — 없으면 지역 롤업이 'Unknown' 으로 묶이고 지도 좌표가 사라진다.
            const siteLoc0 = siteVc.location && typeof siteVc.location === 'object' && !Array.isArray(siteVc.location) ? siteVc.location : (vc.location ?? siteVc.location ?? null);
            // v2.611(감사 AUTHZ2611-05): location.region 은 **인가 입력**이다 — 지역 범위 계정의 판정(auth/scope.js)이 스냅샷의
            //   region 을 본다. 엣지가 보낸 region 을 그대로 쓰면 소유 엣지가 자기 vCenter 를 다른 지역 범위 계정에 보이게 할 수
            //   있었다(v2.548 F5 '엣지가 귀속을 정하지 못하게' 의 범위 축 누락). 등록부에 region 이 있으면 그것이 이기고, 도시·
            //   좌표 같은 표시값은 엣지 값을 그대로 둔다(v2.600 RECENT2600-01 — 표시값을 버리면 지도가 빈다).
            const siteLoc = withRegistryRegion(siteLoc0, vc);
            // v2.607 LEFT2607-04·WEB2607-06: collectSource 는 여기서 'site'(수집 경로)로 덮인다 — 엣지가 SOAP 대신 REST 목록으로
            //   받은 저품질 스냅샷이면 그 표지(collectSource:'rest')가 사라지므로 **collectMethod** 로 보존한다(화면이 경보 미조회를 말한다).
            const siteMethod = typeof siteVc.collectMethod === 'string' && siteVc.collectMethod ? siteVc.collectMethod
              : (typeof siteVc.collectSource === 'string' && siteVc.collectSource && siteVc.collectSource !== 'site' ? siteVc.collectSource : undefined);
            merged.vcenters.push({ ...siteVc, location: siteLoc, id: vc.id, collectSource: 'site', ...(siteMethod ? { collectMethod: siteMethod.slice(0, 16) } : {}), collectedBy: inv.agent, receivedAt: inv.at, stale, ...(edgeStale ? { edgeStale: true } : {}), staleSince: edgeSince ?? undefined });
            // v2.599(CEN-2599-01·02) 2차 방어: 디스크에 이미 저장된 옛 push 에 객체가 아닌 원소나 **다른 vCenter** 의 원소가
            //   있어도 병합하지 않는다 — null 하나가 rollupsOf 에서 throw 해 전 함대 스냅샷이 매 주기 멈췄다.
            const own = (a) => (Array.isArray(a) ? a.filter((x) => x && typeof x === 'object' && !Array.isArray(x) && (x.vcenterId == null || String(x.vcenterId) === vc.id)) : []);
            for (const x of own(s.hosts)) merged.hosts.push(x);
            for (const x of own(s.vms)) merged.vms.push(x);
            for (const x of own(s.datastores)) merged.datastores.push(x);
            for (const x of own(s.networks)) merged.networks.push(x);
            for (const x of own(s.alarms)) merged.alarms.push(x);
          } else {
            merged.vcenters.push({ id: vc.id, name: vc.name, location: vc.location, status: 'pending', collectSource: 'site', note: corpMismatch ? '담당 엣지가 아닌 엣지의 자료라 싣지 않음(엣지 이관 확인)' : '사이트 에이전트 수집 대기' });
          }
          continue;
        }
        const c = this.vcCache.get(vc.id);
        // v2.590: 인증 실패 정지 기록(있으면 항목에 싣는다 — 화면이 '멈췄다' 를 말한다). 캐시가 ok 면
        // (방금 성공했거나 정지 전 값) 기록은 이미 지워졌거나 무관하다.
        const authStop = c?.ok ? null : authStopView(vcAuthGuard.authStopFor(vc));
        if (c?.ok) {
          const s = c.data; from.set(String(vc.id), c.from);
          // 89회차 F1: 정상 분기 · lastGood 분기도 등록부 region 이 이긴다(v2.611 AUTHZ2611-05 — 점검중 · 위임 분기만 고쳤다). 캐시의 location 은
          //   수집 시각의 등록부 값이라, 관리자가 region 을 바꾸면 다음 수집까지(실패 중 lastGood 이면 보존 창 6시간까지) 지역 범위 판정이 옛 region 을 봤다.
          // 수집 작업자 장애로 새 값을 받지 못하는 중(유예 안) — 연결 상태는 그대로 두고 '오래됨' 을 싣는다(staleBy 로 엣지 보고 끊김과 가른다 — alerts.js 는 이 줄에
          //   '엣지 보고 끊김' 알림을 내지 않는다). 공용 판정(metrics/unreadVcenters.js)이 '지금 값 아님' 으로 읽어 샘플러 · 집계가 이 vCenter 를 따로 센다.
          merged.vcenters.push(c.workerFaultAt ? { ...withRegistryVcenter(s.vcenter, vc), stale: true, staleSince: c.at, staleBy: 'collect-worker' } : withRegistryVcenter(s.vcenter, vc));
          pushAll(merged.hosts, s.hosts);
          pushAll(merged.vms, s.vms);
          pushAll(merged.datastores, s.datastores);
          pushAll(merged.networks, s.networks);
          pushAll(merged.alarms, s.alarms);
        } else if (c && !c.ok) {
          merged.collectionErrors.push({ vcenterId: vc.id, name: vc.name, ...c.err, at: c.at, fallback: isAuto, ...(authStop ? { authStopped: authStop } : {}) });
          if (c.lastGood?.vcenter && (Date.now() - (c.lastGoodAt || 0)) <= LASTGOOD_HOLD_MS) {
            // 마지막 정상 수집을 이월(보존 창 안) — 상태는 unreachable + stale 로 표시해 낡은
            // 데이터임을 알리되, 인벤토리·알람은 유지해 소실 플랩·ipam.db 재기록·알람 재발송을 막는다.
            const s = c.lastGood; from.set(String(vc.id), c.from);
            merged.vcenters.push({ ...withRegistryVcenter(s.vcenter, vc), status: 'unreachable', stale: true, staleSince: c.lastGoodAt, error: c.err.message, hint: c.err.hint, code: c.err.code, ...(authStop ? { authStopped: authStop } : {}) });
            pushAll(merged.hosts, s.hosts);
            pushAll(merged.vms, s.vms);
            pushAll(merged.datastores, s.datastores);
            pushAll(merged.networks, s.networks);
            pushAll(merged.alarms, s.alarms);
          } else if (isAuto && pushSite(merged, getMock(), vc.id, { mock: true })) {
            // 91회차(89 F1 반증 — 형제 분기): 목으로 채운 항목도 등록부 region 이 이긴다(목 데이터의 지역으로 지역 범위 판정이 갈렸다).
            const li = merged.vcenters.length - 1;
            if (merged.vcenters[li]?.id === vc.id) merged.vcenters[li] = withRegistryVcenter(merged.vcenters[li], vc);
            // auto 폴백: 목 데이터에 이 vc.id가 있으면 그걸로 채운다.
            // v2.443: 채운 vCenter 에 mock 표시를 남긴다 — 이 데이터는 가짜라서 중앙에 push 하면
            // 안 되는데, DATA_SOURCE 는 'auto' 라 기존 차단(source==='mock')을 그냥 통과했다.
          } else {
            // 보존 창을 넘긴 장기 장애(또는 lastGood 없음) → 최소 unreachable 엔트리(인벤토리는 비움).
            merged.vcenters.push({ id: vc.id, name: vc.name, location: vc.location, status: 'unreachable', error: c.err.message, hint: c.err.hint, code: c.err.code, ...(authStop ? { authStopped: authStop } : {}) });
          }
        } else if (authStop) {
          // v2.590: 재시작 직후처럼 캐시는 없는데 정지 기록(파일)이 남아 있는 경우. 주기 수집이 이 vCenter 를
          // 건너뛰므로 'pending(첫 수집 중 — 기다리면 채워진다)' 으로 두면 **영원히 채워지지 않는 거짓 안내**가
          // 된다(v2.509 규약). 연결 실패로 두고 정지 사실을 싣는다.
          merged.collectionErrors.push({ vcenterId: vc.id, name: vc.name, message: authStop.reason, at: authStop.at, fallback: false, authStopped: authStop });
          merged.vcenters.push({ id: vc.id, name: vc.name, location: vc.location, status: 'unreachable', error: authStop.reason, hint: '인증 실패 — 계정/비밀번호 또는 권한을 확인하세요.', authStopped: authStop });
        } else {
          merged.vcenters.push({ id: vc.id, name: vc.name, location: vc.location, status: 'pending' });
        }
      }

      merged.generatedAt = new Date().toISOString();
      const next = withRollups(applyAlarmMutes(await overlayIdracPower(merged)));
      Object.defineProperty(next, 'collectedFrom', { value: from });   // 열거되지 않는 칸 — 응답 · 저장 · push 에 실리지 않는다. 비밀번호 변경이 '어느 vCenter 의 VM 인가' 를 정할 때 쓴다(pwrotate/targets.js)
      this.snapshot = next;
      this._merged = true;
      try { snapCacheSweep(this.snapshot.generatedAt); } catch { /* 캐시 정리 실패는 수집에 영향 없음 */ } // v2.617: 옛 세대 응답 캐시가 옛 스냅샷을 붙잡지 않게
      this.syncLedger();
      followSnapshot(this.snapshot);   // 서비스 트리(고친 기록이 있는 vCenter 만)가 vCenter 의 폴더 이름 · 자리를 따라간다 — 기다리지 않는다
      this.lastError = null;
    } catch (err) {
      this.lastError = err.message;
      console.error('[store] refresh failed:', err.message);
    }
  }

  // Export the current IP inventory to the shareable SQLite ledger (best-effort,
  // non-blocking) so other programs can read CONFIG_DIR/ipam.db.
  // 폴링마다 generatedAt이 바뀌어도 IP 내용이 동일하면 DELETE+INSERT(디스크 fsync)를 건너뛴다
  // — 30개·고RTT 확장 시 매 주기 수천 행 재기록으로 이벤트 루프가 막히는 것을 방지(성능 설계).
  syncLedger() {
    try {
      // v2.619(PERF-1): 원장 '입력' 지문이 직전 **성공한** 동기화와 같으면 원장 재구성·행 서명을 건너뛴다(결과 동일 —
      //   ledgerInputSignature 머리말). 30초마다 84~162ms 이벤트 루프를 막던 것(buildIpamRows·서명·행 GC)의 대부분이다.
      //   입력 지문이 모르는 입력이 생겨도 LEDGER_FULL_CHECK_MS 마다 한 번은 전량을 다시 만들어 서명과 비교한다.
      const now = Date.now();
      const inSig = ledgerInputSignatureOf(this.snapshot); // v2.733 C6-01: 같은 값을 서브넷 목록 라우트가 다시 쓴다(스냅샷 객체별 기억)
      const fullDue = now - (this._ledgerFullAt || 0) >= LEDGER_FULL_CHECK_MS;
      if (inSig === this._lastLedgerInputSig && !fullDue) {
        this.ledgerInputSkips = (this.ledgerInputSkips || 0) + 1;
        return;
      }
      this._ledgerFullAt = now;
      const seq = (this._ledgerSeq = (this._ledgerSeq || 0) + 1);
      const snap = this.snapshot;
      const size = (Array.isArray(snap?.vms) ? snap.vms.length : 0) + (Array.isArray(snap?.hosts) ? snap.hosts.length : 0) + scanResultCount();
      const st = this.ledgerAsync || (this.ledgerAsync = { builds: 0, cancelled: 0, changed: 0, changedStreak: 0, syncFallbacks: 0, last: null });
      // 양보 경로가 '입력이 도중에 바뀜' 으로 연달아 버려지면(관리 입력이 계산 시간보다 자주 바뀐다) 이번에는 예전처럼 동기로 만든다 — 진행 보장.
      const starving = st.changedStreak >= LEDGER_CHANGED_STREAK_MAX;
      if (size < _ledgerAsyncMin || starving) {
        if (starving) { st.syncFallbacks += 1; st.changedStreak = 0; }
        const { rows } = buildIpamRows(snap);
        this._commitLedger(seq, inSig, rows, ledgerSignature(rows));
        return;
      }
      // v2.731 A6-02: 큰 원장은 양보 경로(위 머리말). 실패는 build 단계로 남긴다(무음 실패 금지 — v2.603).
      const isStale = () => seq !== this._ledgerSeq;
      const t0 = Date.now();
      st.builds += 1;
      (async () => {
        const stats = {};
        const out = await buildIpamRowsAsync(snap, '', null, { isCancelled: isStale, stats });
        const sig = out ? await ledgerSignatureAsync(out.rows, { isCancelled: isStale }) : null;
        const result = out == null ? (stats.aborted || 'cancelled') : (sig == null || isStale() ? 'cancelled' : 'ok');
        if (result === 'cancelled') st.cancelled += 1;
        else if (result === 'changed') { st.changed += 1; st.changedStreak += 1; } else st.changedStreak = 0;
        st.last = { at: Date.now(), ms: Date.now() - t0, rows: out ? out.rows.length : null, yields: stats.yields ?? null, result };
        if (result === 'ok') this._commitLedger(seq, inSig, out.rows, sig);
      })().catch((e) => this._noteLedger(false, { stage: 'build', message: String(e?.message || e) }, null));
    } catch (e) {
      // v2.603(감사 CEN2603-03 후속): 예전에는 `catch { /* best effort */ }` 라 원장 계산이 던지면(예: 전개 push RangeError)
      //   ipam.db 동기화가 **로그 한 줄 없이** 멈췄다. 상태에 남기고(storeStatus().ledgerSync) 콘솔에도 적는다(같은 사유는 1시간에 1줄).
      this._noteLedger(false, { stage: 'build', message: String(e?.message || e) }, null);
    }
  }

  /** 원장 행과 서명으로 쓰기를 내보내거나(내용이 바뀌었으면) 생략한다 — 동기·양보 두 경로가 이것 하나를 쓴다(v2.731). */
  _commitLedger(seq, inSig, rows, sig) {
    if (sig === this._lastLedgerSig) { this._lastLedgerInputSig = inSig; return; } // 내용 변동 없음 → 쓰기 생략
    // v2.620(RECENT2620-01 — v2.619 가 만든 회귀): 쓰기를 내보내는 순간 ipam.db 내용은 '미정' 이다. 기억을 비우지 않으면
    //   쓰기 B 가 진행 중일 때 내용이 A 로 되돌아간 호출이 위 분기(sig === 옛 A)로 생략되고, B 는 seq 가 맞지 않아 기억을
    //   갱신하지 못해 DB 에 B 가 남은 채 입력 지문 생략·전량 확인까지 전부 '같다' 고 판단했다(대역 정책 저장 직후 삭제로 재현).
    //   쓰기는 워커 한 줄로 순서대로 끝나므로 마지막(seq 가 현재인) 성공만 기억을 다시 세운다.
    this._lastLedgerSig = null; this._lastLedgerInputSig = null;
    // 서명은 쓰기 '성공 후'에 기록 — 외부 리더의 락 등으로 쓰기가 실패했는데 서명만 갱신되면
    // 내용이 실제로 바뀔 때까지 재시도가 영영 없어 ipam.db가 낡은 채 남는다. 입력 지문도 같은 규칙이다 —
    // 실패한 입력을 기억하면 다음 틱이 건너뛰어 재시도가 없어진다. 늦게 끝난 옛 쓰기는 새 쓰기의 기억을 덮지 않는다(seq).
    syncLedger(rows).then((ok) => {
      if (ok) {
        if (seq === this._ledgerSeq) { this._lastLedgerSig = sig; this._lastLedgerInputSig = inSig; }
        this._noteLedger(true, null, rows.length);
      }
      else this._noteLedger(false, { stage: 'write', message: 'ipam.db 쓰기 실패(사유는 [ipam] 로그)' }, rows.length);
    }, (e) => this._noteLedger(false, { stage: 'write', message: String(e?.message || e) }, rows.length));
  }

  /** 원장 동기화 결과 기록 + 스로틀 경고(v2.603). */
  _noteLedger(ok, err, rows) {
    const prev = this.ledgerSync;
    const now = Date.now();
    if (ok) { this.ledgerSync = { ok: true, at: now, rows, lastOkAt: now, streak: 0 }; return; }
    const streak = prev && !prev.ok ? (prev.streak || 0) + 1 : 1;
    this.ledgerSync = { ok: false, at: now, rows, stage: err.stage, error: err.message.slice(0, 300), streak, lastOkAt: prev?.lastOkAt || null };
    if (ledgerWarnLog('ledger', `${err.stage}|${err.message}`, now)) {
      console.warn(`[store] IP 원장(ipam.db) 동기화 실패(${err.stage === 'build' ? '원장 계산' : '저장'} · 연속 ${streak}회): ${err.message.slice(0, 300)}`);
    }
  }

  /**
   * v2.675(v2.672 남은 일 — '첫 수집 중 화면의 0 표시'): 첫 병합 전 스냅샷은 vCenter 가 하나도 없는 빈 스냅샷이라 화면이
   * 'vCenter 0/0 연결 · 가상 서버 0대' 에 경영 보기 헤드라인은 '0개 법인 인프라가 정상 운영 중' 이라고 말했다(28곳 첫 수집은
   * 동시 8 · vCenter 당 데드라인 90초+라 수 분이 걸린다). 등록부만으로 각 vCenter 를 '첫 수집 중(pending)' 으로 둔 골격을 먼저
   * 게시한다 — 화면은 이미 pending 을 '기다리면 채워집니다' 로 말한다(v2.509 loadState).
   * ⚠ 골격에는 **인벤토리를 싣지 않는다** — 위임(site) vCenter 의 디스크 캐시를 실으면 함대 합계가 그 일부만으로 계산된다
   *   (지표 샘플러의 전체 합계·VM 수량 추이에 '거짓 하락'). 첫 병합부터 예전과 같다. 그래서 위임 vCenter 도 골격에서는 pending 이다.
   * ⚠ IP 원장(syncLedger)·전력 적재·측정 전력 귀속은 하지 않는다 — 빈 골격으로 외부 공유 ipam.db 를 덮으면 안 된다.
   * 자격증명 거부로 멈춘 vCenter 는 병합과 같이 unreachable + authStopped 다('기다리면 된다' 는 거짓 — v2.590).
   * @returns {boolean} 게시했으면 true
   */
  /**
   * v3.42.0(공개 API 반증 재확인 R-2): 지금 스냅샷이 첫 수집 전 것인가 — 기동 때의 빈 스냅샷(골격 게시 전 · 기동 때부터 등록부 읽기 오류) 또는 골격(initial).
   *   생성자의 빈 스냅샷에는 initial 표지가 없고(emptySnapshot 은 병합의 바탕이라 건드리지 않는다) 내부 소비처 40여 곳의 initial 판정도 바꾸지 않으려고
   *   **정체성**으로 본다 — 병합 · 목 데이터 · 테스트의 직접 대입은 새 객체라 자연히 false 가 된다.
   */
  beforeFirstCollection() { return this.snapshot === this._bootSnapshot || this.snapshot?.initial === true; }

  publishSkeleton(vcenters, dataSource) {
    if (this._merged) return false;
    const skel = emptySnapshot();
    skel.source = dataSource;
    skel.initial = true;    // 첫 병합 전 골격(인벤토리 없음) — 소비처가 '수집 전' 을 구분할 수 있게
    for (const vc of Array.isArray(vcenters) ? vcenters : []) {
      if (!vc || !vc.id) continue;
      const base = { id: vc.id, name: vc.name, location: vc.location };
      if (vc.enabled === false) { skel.vcenters.push({ ...base, status: 'disabled' }); continue; }
      if (vc.maintenance) { skel.vcenters.push({ ...base, status: 'maintenance', maintenance: true }); continue; }
      if (vc.collectMode === 'site') { skel.vcenters.push({ ...base, status: 'pending', collectSource: 'site' }); continue; }
      const authStop = authStopView(vcAuthGuard.authStopFor(vc));
      if (authStop) {
        skel.collectionErrors.push({ vcenterId: vc.id, name: vc.name, message: authStop.reason, at: authStop.at, fallback: false, authStopped: authStop });
        skel.vcenters.push({ ...base, status: 'unreachable', error: authStop.reason, hint: '인증 실패 — 계정/비밀번호 또는 권한을 확인하세요.', authStopped: authStop });
        continue;
      }
      skel.vcenters.push({ ...base, status: 'pending' });
    }
    this.snapshot = withRollups(applyAlarmMutes(skel));
    try { snapCacheSweep(this.snapshot.generatedAt); } catch { /* */ }
    return true;
  }

  start() {
    // v2.479(감사 코어 B-2): 자격증명 복호 모듈(secretVault 지연 import)이 준비된 뒤 첫 수집 — 암호문 로그인 방지.
    secretsReady.then(() => this.refresh({ scheduled: true })).catch(() => {});
    this.timer = setInterval(() => { this.refresh({ scheduled: true }).catch(() => {}); }, config.pollIntervalMs);
    this.timer.unref?.();
  }

  get() {
    return this.snapshot;
  }
}

/**
 * vCenter 1곳 수집 데드라인 = max(건별 시한 × 3, 90초).
 * v2.598 T2598-03: 시한은 상한(10분)으로 자른 값으로 곱한다 — 옛 저장값이 715,827,883ms 이상이면 ×3 이
 * 2^31 을 넘어 setTimeout 이 1ms 로 바뀌고 데드라인이 즉시 발화해 그 vCenter 수집이 영원히 실패했다.
 */
export const vcDeadlineMs = (vc) => Math.max(90_000, effectiveRequestTimeoutMs(vc?.timeoutMs, 30_000) * 3);

/**
 * vCenter 1곳 수집 + 데드라인(v2.590 — 감사 F7, v2.417 규약).
 *
 * 예전에는 `Promise.race([collectFromVCenter(vc), guard])` 로 **결과만 포기**했다 — 버려진 수집이 남은
 * SOAP 왕복(건당 최대 30초 × 9회 이상)을 계속 돌리는 동안 `_refreshing` 이 풀리고, 다음 주기가 같은
 * vCenter 에 **두 번째 세션**을 열었다(COLLECT_CONCURRENCY 는 버려진 수집을 세지 않는다). 이제 데드라인에
 * 신호를 **abort** 해 진행 중인 요청을 실제로 끊는다. race 는 남긴다 — 신호가 닿지 않는 구간(워커 파싱 등)이
 * 있어도 결과 대기는 데드라인에서 끝나야 한다.
 * @returns {Promise<object>}
 */
export function collectWithDeadline(vc, deadlineMs, collect = collectFromVCenter) {
  const ac = new AbortController();
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      ac.abort(new Error('vCenter 수집 데드라인'));
      reject(new Error(`vCenter 수집 데드라인 초과(${Math.round(deadlineMs / 1000)}초) — 응답이 느립니다`));
    }, deadlineMs);
    timer.unref?.();
  });
  const work = Promise.resolve().then(() => collect(vc, { signal: ac.signal }));
  work.catch(() => {}); // 데드라인 뒤의 abort 거부가 unhandled 로 남지 않게
  return Promise.race([work, guard]).finally(() => clearTimeout(timer));
}

// 목 스냅샷에서 vcId에 해당하는 사이트를 target에 복사. vc를 찾았으면 true(호출부가 폴백
// 엔트리 삽입 여부를 판단).
function pushSite(target, source, vcId, mark = null) {
  const vc = source.vcenters.find((v) => v.id === vcId);
  if (vc) target.vcenters.push(mark ? { ...vc, ...mark } : vc);
  pushAll(target.hosts, source.hosts.filter((h) => h.vcenterId === vcId));
  pushAll(target.vms, source.vms.filter((v) => v.vcenterId === vcId));
  pushAll(target.datastores, source.datastores.filter((d) => d.vcenterId === vcId));
  pushAll(target.networks, source.networks.filter((n) => n.vcenterId === vcId));
  pushAll(target.alarms, source.alarms.filter((a) => a.vcenterId === vcId));
  return !!vc;
}

function emptySnapshot() {
  return {
    generatedAt: new Date().toISOString(),
    source: getDataSource(),
    vcenters: [], hosts: [], vms: [], datastores: [], networks: [], alarms: [],
    collectionErrors: [],
    rollups: null,
  };
}

/** Compute global / regional / per-vCenter rollups used by the dashboard. */
function withRollups(snap) {
  if (!snap.collectionErrors) snap.collectionErrors = [];
  snap.rollups = rollupsOf(snap);
  return snap;
}

/**
 * 범위 제한 계정용 롤업(v2.583 감사 #20). ⚠ 전체 롤업을 **필터링하면 안 된다** — `byRegion` 한 행은 그
 *   지역의 **모든** vCenter 합이라(같은 지역의 다른 법인 대수·전력이 섞인다), `global` 은 전 함대 합이다.
 *   v2.582 까지 `/overview` 는 byRegion 을 존재하지 않는 `r.region` 으로 걸러 빈 배열을 주고 `global` 은
 *   **그대로** 내보냈다(범위 계정이 전 함대 vCenter·호스트·VM 수를 봤다 — 실측 11/186/2242).
 *   허용 vCenter 의 원소만으로 **다시 계산**한다. 전 함대 값(iDRAC 등록 수·미매핑 전력)은 null 로 비운다.
 */
export function scopedRollups(snap, allowed) {
  const inV = (x) => allowed.has(x.vcenterId);
  const mp = snap.measuredPower;
  let measuredPower = null;
  if (mp) {
    const byVc = {}; let totalWatts = 0; let servers = mp.countByVc ? 0 : null; // 구 스냅샷(countByVc 없음)은 모른다 — 지어내지 않는다
    const countByVc = mp.countByVc ? {} : null; // v2.607 WEB2607-05: vCenter 별 측정 대수도 넘긴다(0대면 powerKw null)
    for (const id of allowed) {
      const w = Number(mp.byVc?.[id]) || 0; if (w) { byVc[id] = w; totalWatts += w; }
      if (servers != null) { const c = Number(mp.countByVc[id]) || 0; servers += c; if (c) countByVc[id] = c; }
    }
    measuredPower = { totalWatts: Math.round(totalWatts), servers, byVc, ...(countByVc ? { countByVc } : {}) };
  }
  const view = {
    vcenters: (snap.vcenters || []).filter((v) => allowed.has(v.id)),
    hosts: (snap.hosts || []).filter(inV), vms: (snap.vms || []).filter(inV),
    datastores: (snap.datastores || []).filter(inV), networks: (snap.networks || []).filter(inV),
    alarms: (snap.alarms || []).filter(inV), measuredPower,
  };
  return rollupsOf(view, { scoped: true });
}

/**
 * v2.594(감사 LO-1 = v2.593 DATA-03): 연결 끊긴 호스트의 사용량은 **모른다** — 수집기가 빈 quickStats 를 0 으로
 * 싣는데 용량은 남아, 사용률(%)의 분모만 커져 전체 CPU·MEM 사용률이 낮게 보였다(합성 스냅샷 80% → 40%).
 * 사용률의 분모·분자는 사용량을 읽을 수 있는 호스트만 쓴다. **전체 용량(GHz·GB) 합계는 그대로** 모든 호스트다 —
 * 끊긴 호스트도 설치된 용량이고, 빠진 대수는 hostsDisconnected 가 이미 밝힌다.
 */
export const usageReadable = (h) => h.connectionState !== 'DISCONNECTED' && h.connectionState !== 'NOT_RESPONDING';

/**
 * v2.733(점검 3회차 C2-06): 호스트 용량(코어·CPU 총량·메모리 총량)을 읽었는가. REST 폴백 vCenter(vcenter/restClient.js — 목록 API 에
 *   하드웨어 요약이 없다)의 호스트는 세 필드가 **없다**. 예전에는 `|| 0` 으로 더해져 그 법인 코어 0 · vCPU:코어 0 · 오버커밋 0% 라는
 *   거짓이 됐다. 용량 합계·과할당 비율은 이것이 참인 호스트만 쓰고, 거짓인 호스트는 개수로 밝힌다(hostsCapacityUnknown·capacityUnknown).
 *   54회차 F5(정정): 예전 이 자리의 'SOAP 경로는 세 필드를 항상 수로 싣는다(0 일 수는 있다)' 가 결함이었다 — 못 읽은 용량이 0 으로 실려 이 판정을 통과했다.
 *   이제 SOAP 도 못 읽음 · 0 이하를 null 로 싣는다(soapClient hostCapacityOf). 웹 판정은 `web/src/hostCapacity.js` — 같은 입력에 같은 답(test/leftoverC56 대조).
 */
/**
 * v2.771(점검 R6-F3-3): VM GPU 장치 조회가 실패한 스냅샷(`vcenter.vmGpuUnknown` — soapClient)에 직전 스냅샷의 vm.gpu 를 이월한다.
 * 실패한 주기의 vm.gpu=null 은 'GPU 없음' 과 같은 값이라, 그대로 두면 GPU VM 수·호스트별 할당·게스트 GPU 수집 대상이 그 주기 0 이 된다.
 * 같은 id **이고 같은 이름**인 VM 에만 싣는다(접속처를 바꿔 같은 moref 가 다른 VM 이 된 경우를 줄인다). 표지는 그대로 둔다 —
 * 이월한 값은 '지금 읽은 값' 이 아니다. 이월한 수를 vmGpuCarried 로 싣는다. snap 을 제자리에서 고친다(갓 받은 스냅샷).
 * @returns {number} 이월한 VM 수
 */
export function carryVmGpu(snap, prevSnap) {
  if (!snap?.vcenter || snap.vcenter.vmGpuUnknown !== true) return 0;
  const prevVms = Array.isArray(prevSnap?.vms) ? prevSnap.vms : [];
  const prev = new Map();
  for (const v of prevVms) if (v && v.id != null && v.gpu) prev.set(v.id, v);
  let n = 0;
  if (prev.size && Array.isArray(snap.vms)) {
    for (const v of snap.vms) {
      if (!v || v.gpu) continue;
      const p = prev.get(v.id);
      if (p && p.name === v.name) { v.gpu = p.gpu; n += 1; }
    }
  }
  snap.vcenter.vmGpuCarried = n;
  return n;
}
// 반증 K1(54회차 F5): 0 이하도 못 읽음 — 예전 판 엣지는 못 읽은 용량을 0 으로 올리고 중앙 정제(INV_NUM_KEYS)를 그대로 지난다(0 코어 · 0 MHz · 0 MB 호스트는 실재하지 않는다)
export const hostCapacityKnown = (h) => !!h && [h.cpuCores, h.cpuTotalMhz, h.memTotalMB].every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);

/**
 * v2.599 RECENT2599-03: 데이터스토어 사용량을 읽었는가 — usedGB·freeGB 가 둘 다 null 이면 못 읽은 것이다
 * (v2.598 부터 SOAP 경로도 freeSpace 가 없으면 null 을 낸다). vmtrack diffDatastores 와 같은 규칙.
 */
export const dsUsageReadable = (d) => d.usedGB != null || d.freeGB != null;
export const dsUsedOf = (d) => (d.usedGB != null ? d.usedGB : Math.max(0, (d.capacityGB || 0) - d.freeGB));
/** v2.622(감사 RECENT-02): '사용량 미상' 으로 세는 DS — 롤업 datastoresUsageUnknown 과 같은 기준(일일 헬스체크가 공유한다). */
// v2.733(C2-06): REST 폴백이 용량 자체를 못 읽은 DS 는 capacityGB 가 **명시적 null** 이다 — 그것도 '사용량 미상' 으로 센다(조용히 빠지지 않게).
//   (undefined 는 예전처럼 0 으로 본다 — 용량 필드를 싣지 않는 옛 스냅샷·픽스처의 뜻을 바꾸지 않는다.)
export const dsUsageUnknownOf = (d) => !!d && !dsUsageReadable(d) && (d.capacityGB === null || (d.capacityGB || 0) > 0);

/**
 * v2.732(점검 2회차 B2-01): 담당 엣지의 push 가 SITE_STALE_MS 를 넘긴 위임(site) vCenter — **status 와 무관**하게 센다.
 * 병합(위 site 분기)은 엣지가 마지막으로 보낸 status 를 그대로 두고 `stale`·`receivedAt` 만 붙인다 — 그래서 헤더 'N/M' 의
 * 연결 수에는 그대로 들어가고(구버전 화면·V4·V6 계약이라 바꾸지 않는다), 며칠 전 값이 지금 값처럼 보였다(v2.570 이 '가장 위험한
 * 거짓' 이라 적은 상태). 롤업 vcentersStale · /health · 공개 API /inventory/collection 이 **이 판정 하나**를 쓴다.
 * 접속 실패로 마지막 정상 값을 이월 중인 직접 수집 vCenter(LASTGOOD — status unreachable)는 이미 '불가' 로 보이므로 여기 넣지 않는다.
 */
export const siteInventoryStale = (v) => !!v && v.collectSource === 'site' && v.stale === true;

/**
 * v2.732(점검 2회차 B2-05): 경보를 **조회하지 않은** vCenter — REST 폴백 수집(restClient.js `alarmsUnknown:true · alarms:[]`)과
 * 엣지가 REST 로 받은 위임 vCenter(병합이 collectMethod 로 보존). 이 vCenter 의 경보 0 건은 '0 건' 이 아니라 '모른다' 다.
 * 웹 `views/restFallbackText.js alarmsUnknown` 과 같은 규칙(번들 경계라 두 벌 — 서버 판정은 이것 하나).
 */
export const vcAlarmsUnknown = (v) => !!v && typeof v === 'object' && (v.alarmsUnknown === true
  || (Array.isArray(v.restUnknown) && v.restUnknown.includes('alarms'))
  || v.collectSource === 'rest' || v.collectMethod === 'rest');

function rollupsOf(snap, { scoped = false } = {}) {
  const sum = (arr, fn) => arr.reduce((a, x) => a + (fn(x) || 0), 0);

  // 전역 카운터 단일 루프(v2.343 #10): 종전엔 filter/sum 으로 호스트 8회·VM 2회·알람 2회·DS 2회
  // 전체 재순회했다(6.5천 객체 × ~12패스, 매 30초). 값은 종전과 동일 — 패스 수만 통합.
  const hc = { connected: 0, maintenance: 0, disconnected: 0, cores: 0, cpuT: 0, cpuU: 0, memT: 0, memU: 0, cpuTR: 0, memTR: 0, powerW: 0, powerReporting: 0, capUnknown: 0 };
  // v2.733(C2-02): 읽지 못한 vCenter·끊긴 호스트의 vCenter 추정 전력은 측정 전력이 없을 때의 폴백 합계에도 넣지 않는다(overlayIdracPower 와 같은 판정).
  const vcOn = loadPowerSettings().includeVcenterPower !== false;
  const vcSkip = { unread: unreadVcenterReasons(snap), hostReadable: usageReadable };
  for (const h of snap.hosts) {
    if (h.connectionState === 'CONNECTED') hc.connected++;
    else if (h.connectionState === 'MAINTENANCE') hc.maintenance++;
    else if (h.connectionState === 'DISCONNECTED') hc.disconnected++;
    // v2.733(C2-06): 용량 합계는 **읽은 필드만** 더한다(없는 필드는 0 이 아니라 빠진 것 — 수치는 예전 `|| 0` 과 같다) ·
    //   세 필드 중 하나라도 못 읽은 호스트(REST 폴백)는 hostsCapacityUnknown 으로 센다(조용히 빠지지 않게).
    hc.cores += h.cpuCores || 0;
    hc.cpuT += h.cpuTotalMhz || 0; hc.memT += h.memTotalMB || 0;
    if (usageReadable(h)) { hc.cpuU += h.cpuUsageMhz || 0; hc.memU += h.memUsageMB || 0; hc.cpuTR += h.cpuTotalMhz || 0; hc.memTR += h.memTotalMB || 0; }
    if (!hostCapacityKnown(h)) hc.capUnknown++;
    if (h.powerWatts > 0 && !vcPowerSkipReason(h, vcSkip)) { hc.powerW += h.powerWatts; hc.powerReporting++; }
  }
  const vcPowerSkipped = vcOn ? vcPowerSkippedOf(snap.hosts, vcSkip) : null;
  let vmsOn = 0, templates = 0;
  for (const v of snap.vms) { if (v.powerState === 'POWERED_ON') vmsOn++; if (v.template) templates++; }
  let alCrit = 0, alWarn = 0;
  for (const a of snap.alarms) {
    if (a.severity === 'critical') alCrit++;
    else if (a.severity === 'warning') alWarn++;
  }
  // v2.599 RECENT2599-03: 사용량을 못 읽은 DS 는 용량·사용량 **양쪽에서** 뺀다(부분 합 = 거짓 하락). 개수는 datastoresUsageUnknown.
  let storCapGB = 0, storUsedGB = 0, dsUsageUnknown = 0;
  for (const d of snap.datastores) {
    if (!dsUsageReadable(d)) { if (dsUsageUnknownOf(d)) dsUsageUnknown++; continue; }
    storCapGB += d.capacityGB || 0; storUsedGB += dsUsedOf(d);
  }
  const cpuTotalMhz = hc.cpuT, cpuUsedMhz = hc.cpuU, memTotalMB = hc.memT, memUsedMB = hc.memU;

  const global = {
    vcenters: snap.vcenters.length,
    vcentersConnected: snap.vcenters.filter((v) => v.status === 'connected').length,
    vcentersMaintenance: snap.vcenters.filter((v) => v.status === 'maintenance').length,
    // v2.617: 설정에서 꺼 둔 vCenter — '연결 불가' 가 아니다(화면이 불가 계산의 분모에서 뺀다).
    vcentersDisabled: snap.vcenters.filter((v) => v.status === 'disabled').length,
    // v2.618(ARCH-1): 첫 수집 중(pending)과 연결 실패(unreachable)를 따로 센다 — 웹 4곳이 '전체 − 연결 − 점검' 뺄셈으로
    //   불가를 세어 재시작 직후 첫 수집 중인 vCenter 까지 '연결 불가' 로 보였다(v2.509 '기다리면 되는지' 규약).
    vcentersPending: snap.vcenters.filter((v) => v.status === 'pending').length,
    vcentersUnreachable: snap.vcenters.filter((v) => v.status === 'unreachable').length,
    // v2.732(점검 2회차 B2-01): 엣지 push 가 낡은 위임 vCenter — status 와 무관(대개 connected 로 함께 세어진다). 연결 수는 바꾸지 않는다.
    vcentersStale: snap.vcenters.filter(siteInventoryStale).length,
    hosts: snap.hosts.length,
    hostsConnected: hc.connected,
    hostsMaintenance: hc.maintenance,
    hostsDisconnected: hc.disconnected,
    vms: snap.vms.length,
    vmsPoweredOn: vmsOn,
    vmsPoweredOff: snap.vms.length - vmsOn,
    // v2.598 VC2598-09: vms·vmsPoweredOff 에는 **템플릿이 포함**된다(템플릿은 항상 꺼짐). 다른 리포트(샘플러·
    // rightsizing·좀비 등)는 템플릿을 빼므로 숫자가 다를 수 있다 — 정의는 바꾸지 않고(공개 API 대조 계약·화면
    // 전반이 이 값에 묶여 있다) 포함된 개수를 밝혀 화면이 차이를 설명하게 한다.
    templates,
    cpuCores: hc.cores,
    cpuTotalGhz: round(cpuTotalMhz / 1000, 1),
    cpuUsedGhz: round(cpuUsedMhz / 1000, 1),
    cpuUsagePct: pctOrNull(cpuUsedMhz, hc.cpuTR),
    memTotalGB: round(memTotalMB / 1024, 0),
    memUsedGB: round(memUsedMB / 1024, 0),
    memUsagePct: pctOrNull(memUsedMB, hc.memTR),
    // v2.595(감사 R2595-04·05): 사용률에서 뺀 호스트 수·그 기준 용량 — 화면이 used/total 과 % 의 차이를 설명한다.
    hostsUsageExcluded: snap.hosts.length - snap.hosts.filter(usageReadable).length,
    // v2.733(C2-06): 코어·CPU·메모리 총량을 못 읽은 호스트 수(REST 폴백) — 위 총량 합계에서 빠졌다.
    hostsCapacityUnknown: hc.capUnknown,
    cpuTotalReadableGhz: round(hc.cpuTR / 1000, 1),
    memTotalReadableGB: round(hc.memTR / 1024, 0),
    storageTotalTB: round(storCapGB / 1024, 1),
    storageUsedTB: round(storUsedGB / 1024, 1),
    storageUsagePct: pctOrNull(storUsedGB, storCapGB),   // v2.600 LO2600-01 — CPU·메모리와 같은 기준(읽은 DS 0 이면 null)
    datastores: snap.datastores.length,
    datastoresUsageUnknown: dsUsageUnknown,
    networks: snap.networks.length,
    alarms: snap.alarms.length,
    alarmsCritical: alCrit,
    alarmsWarning: alWarn,
    // 총 소비전력: 측정된 '모든' 서버(iDRAC/OME/원격) 합계 — ESXi 호스트로 매핑 안 된 서버도 포함.
    powerWatts: snap.measuredPower ? snap.measuredPower.totalWatts : hc.powerW,
    powerKw: round((snap.measuredPower ? snap.measuredPower.totalWatts : hc.powerW) / 1000, 1),
    powerReporting: snap.measuredPower ? (snap.measuredPower.servers ?? null) : hc.powerReporting,
    // 등록된 Dell iDRAC 서버 수(OME 자동발견 엔트리 제외) — '전력 보고 중' 수량과 비교용.
    powerRegistered: scoped ? null : idracRegisteredCount(), // 전 함대 등록 수 — 범위 계정에는 주지 않는다
    powerUnmappedKw: scoped ? null : round((snap.measuredPower?.byVc?.['(미매핑)'] || 0) / 1000, 1),
    // v2.733(C2-02): 지금 값이 아니라서 합산에서 뺀 vCenter 추정 전력(읽지 못한 vCenter·끊긴 호스트) — { hosts, vcenters, byReason } · 끔이면 null.
    vcPowerSkipped,
  };

  // 성능: 호스트/VM/DS/알람을 vCenter별로 '한 번만' 그룹핑한 뒤 조회한다. 이전에는
  // 그룹마다 snap.hosts.filter(...) 등 전체 재순회로 O(N×그룹수)였다(28 vCenter × 6천 VM).
  const groupByVc = (arr) => {
    const m = new Map();
    for (const x of arr) { let a = m.get(x.vcenterId); if (!a) m.set(x.vcenterId, a = []); a.push(x); }
    return m;
  };
  const hostsByVc = groupByVc(snap.hosts);
  const vmsByVc = groupByVc(snap.vms);
  const dsByVc = groupByVc(snap.datastores);
  const alarmsByVc = groupByVc(snap.alarms);
  const pick = (map, ids) => { const out = []; for (const id of ids) { const a = map.get(id); if (a) for (const x of a) out.push(x); } return out; };

  const byKey = (key) => {
    const groups = new Map();
    for (const v of snap.vcenters) {
      const k = key === 'region' ? v.location?.region || 'Unknown' : v.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(v.id);
    }
    return [...groups.entries()].map(([k, ids]) => {
      const h = pick(hostsByVc, ids);
      const v = pick(vmsByVc, ids);
      const d = pick(dsByVc, ids);
      const a = pick(alarmsByVc, ids);
      const hR = h.filter(usageReadable);   // v2.594: 사용량·사용률은 사용량을 읽을 수 있는 호스트만(용량 합계는 전부)
      const capUnknown = h.length - h.filter(hostCapacityKnown).length; // v2.733(C2-06): 용량을 못 읽은 호스트(sum 은 없는 값을 0 으로 건너뛴다)
      const cpuT = sum(h, (x) => x.cpuTotalMhz), cpuU = sum(hR, (x) => x.cpuUsageMhz);
      const memT = sum(h, (x) => x.memTotalMB), memU = sum(hR, (x) => x.memUsageMB);
      const cpuTR = sum(hR, (x) => x.cpuTotalMhz), memTR = sum(hR, (x) => x.memTotalMB);
      const dR = d.filter(dsUsageReadable);  // v2.599 RECENT2599-03 — 사용량을 못 읽은 DS 는 용량·사용 양쪽에서 뺀다
      const stC = sum(dR, (x) => x.capacityGB), stU = sum(dR, dsUsedOf);
      return {
        key: k,
        vcenters: ids.length,
        hosts: h.length,
        vms: v.length,
        vmsPoweredOn: v.filter((x) => x.powerState === 'POWERED_ON').length,
        templates: v.filter((x) => x.template).length,   // v2.598 VC2598-09 — vms 에 포함된 템플릿 수
        cpuUsagePct: pctOrNull(cpuU, cpuTR),
        memUsagePct: pctOrNull(memU, memTR),
        hostsUsageExcluded: h.length - hR.length,
        hostsCapacityUnknown: capUnknown,
        storageUsagePct: pctOrNull(stU, stC),   // v2.600 LO2600-01 — 사용량을 읽은 DS 가 없으면 0% 가 아니라 모른다(null)
        storageTotalTB: round(stC / 1024, 1),
        // 사용량/전체 병기용(v2.232) — %만으로는 규모가 안 보인다(카드에서 "63% · 69/110 TB" 표기).
        cpuUsedGhz: round(cpuU / 1000, 1),
        cpuTotalGhz: round(cpuT / 1000, 1),
        memUsedGB: Math.round(memU / 1024),
        memTotalGB: Math.round(memT / 1024),
        storageUsedTB: round(stU / 1024, 1),
        datastoresUsageUnknown: d.filter(dsUsageUnknownOf).length,   // v2.733(C2-06): 판정 한 벌(용량 null 포함)
        alarmsCritical: a.filter((x) => x.severity === 'critical').length,
        alarmsWarning: a.filter((x) => x.severity === 'warning').length,
        // 측정 전력을 vCenter 귀속 기준으로 합산(명시 지정·이름·태그). 호스트 미매핑 서버도 그 vCenter에 포함.
        // v2.607 WEB2607-05: 측정 서버가 0대인 묶음은 0 kW 가 아니라 **모른다**(null) — 0 을 주면 화면이 호스트 보고 전력
        //   폴백을 타지 않고 '0 kW'(= 소비 없음이라는 거짓)를 그린다. 측정 대수는 powerServers 로 함께 싣는다.
        //   (countByVc 가 없는 옛 스냅샷은 대수를 모르므로 합이 0 일 때만 null 로 본다.)
        ...powerOf(ids),
      };
    });
  };

  function powerOf(ids) {
    const mp = snap.measuredPower;
    if (!mp) return { powerKw: null, powerServers: 0 };
    const w = ids.reduce((acc, id) => acc + (Number(mp.byVc?.[id]) || 0), 0);
    const n = mp.countByVc ? ids.reduce((acc, id) => acc + (Number(mp.countByVc[id]) || 0), 0) : null;
    const known = n == null ? w > 0 : n > 0;
    return { powerKw: known ? round(w / 1000, 1) : null, powerServers: n };
  }

  // byKey('vcenter')는 호스트/VM/DS 전체를 재순회하므로 vCenter 수만큼 호출하면 O(N²).
  // 한 번만 계산해 Map으로 조회한다.
  const vcRollup = byKey('vcenter');
  const vcMetrics = new Map(vcRollup.map((x) => [x.key, x]));
  // 서비스 인벤토리 8차 보강 후속: 태그 인벤토리(tagInv)는 통째로 sites 에 싣지 않는다 — 상시 폴링 응답(/vcenters App 60초 · vCenter 화면 15초 ·
  //   /overview 15초)이 이 sites 를 그대로 내보낸다. 목 20 vCenter · 5,991 VM 실측 /vcenters 476,434B 중 tagInv 396,888B(83%).
  //   sites 의 tagInv 를 읽는 곳은 0건(웹 · 공개 API 투사 · /platform/summary · 엣지 · pyportal 전수 확인). 판정은 전부 원본 snap.vcenters[].tagInv 에서
  //   읽는다(태그 점검 · 서비스 인벤토리 · 검색 색인 · VM 내보내기 · 비용 · Veeam · 현장 점검) — 원본은 건드리지 않는다(v3.70.0 의 tagVms 만 빼기를 넓혔다).
  const sites = snap.vcenters.map((vc) => {
    const { tagInv: _drop, vmFolders: _drop2, ...rest } = vc;   // vmFolders(서비스 인벤토리 폴더 목록)도 같은 까닭으로 상시 폴링 응답에 싣지 않는다
    rest.metrics = vcMetrics.get(vc.id);
    return rest;
  });

  return { global, byRegion: byKey('region'), sites };
}

const round = (v, d) => Number(v.toFixed(d));
// v2.595(감사 WT-01): 사용량을 읽을 수 있는 호스트가 하나도 없으면 사용률은 '0%' 가 아니라 모른다(null).
const pctOrNull = (used, total) => (total > 0 ? Math.round((used / total) * 100) : null);

export const store = new Store();

/**
 * vCenter 인벤토리 수집 상태(v2.560) — 엣지 로그·진행상태(`edgelog/spec.js`)가 읽는다.
 *
 * 왜 필요한가: 중앙의 '에이전트 수신 트래픽 진단' 이 어떤 엣지의 push 를 `호스트 0 · VM 0` 으로
 * 받으면 화면이 **'빈 인벤토리'** 라고만 말했다. 그런데 그 한 배지가 **조치가 정반대인 상황들**을
 * 덮는다 — 그 엣지에 vCenter 등록이 0개(등록해야 한다) / 첫 수집 중(기다리면 된다) /
 * vCenter 접속 실패(자격증명·방화벽) / mock 데이터라 push 에서 빠졌다 / 그 vCenter 가 실제로 비었다.
 * 이 상태를 중앙이 **당겨서** 읽으면 그 구분이 가능해진다(v2.549 pull — 새 네트워크 허용 불필요).
 *
 * ⚠ **자격증명을 담지 않는다** — vCenter id·이름·상태·오류 문구까지다(호스트명은 오류 문구에
 *   들어갈 수 있고, 그것은 엣지 로그와 같은 노출 수준이다. 응답은 `edgelog/redact.js` 를 지난다).
 * ⚠ 목록에 **상한을 둔다**(64) — 잘렸으면 개수를 밝힌다(조용한 상한 금지).
 */
export function storeStatus() {
  const snap = store.snapshot || {};
  const all = Array.isArray(snap.vcenters) ? snap.vcenters : [];
  const MAX = 64;
  // v2.591(3차 감사 C8): vCenter 항목에는 hosts·hostCount 가 **없다**(스냅샷은 호스트·VM 을 최상위 배열로 둔다) — 예전엔 항상
  //   null 이었고 웹 '빈 인벤토리' 진단이 그 null 을 0 으로 더해 **데이터가 있는 엣지를 '빈 vCenter — 이상이 아닙니다' 로 확신 판정**했다.
  //   최상위 배열을 vcenterId 로 한 번씩 센다(O(N)).
  const hostN = new Map(); const vmN = new Map();
  if (Array.isArray(snap.hosts)) for (const h of snap.hosts) if (h?.vcenterId != null) hostN.set(h.vcenterId, (hostN.get(h.vcenterId) || 0) + 1);
  if (Array.isArray(snap.vms)) for (const v of snap.vms) if (v?.vcenterId != null) vmN.set(v.vcenterId, (vmN.get(v.vcenterId) || 0) + 1);
  const haveArrays = Array.isArray(snap.hosts) && Array.isArray(snap.vms);
  const counts = { total: all.length, ok: 0, pending: 0, unreachable: 0, disabled: 0, mock: 0, site: 0, other: 0 };
  for (const vc of all) {
    if (vc.mock === true) counts.mock += 1;
    if (vc.collectMode === 'site' || vc.collectSource === 'site') counts.site += 1;
    const st = String(vc.status || '').toLowerCase();
    if (st === 'ok' || st === 'connected' || st === '') counts.ok += 1;
    else if (st === 'pending') counts.pending += 1;
    else if (st === 'unreachable') counts.unreachable += 1;
    else if (st === 'disabled') counts.disabled += 1;
    else counts.other += 1;
  }
  return {
    // ⚠ 등록 자체가 0 인 것과 '수집이 아직 없다' 는 다르다 — 둘을 구분할 수 있게 함께 낸다.
    registered: all.length,
    generatedAt: snap.generatedAt || null,
    lastError: store.lastError || null,
    ledgerSync: store.ledgerSync || null, // v2.603: IP 원장(ipam.db) 마지막 동기화 결과(실패 사유·연속 횟수)
    ledgerInputSkips: store.ledgerInputSkips || 0, // v2.619 PERF-1: 입력 지문이 같아 원장 재구성을 건너뛴 틱 수(프로세스 수명)
    ledgerAsync: store.ledgerAsync || null, // v2.731 A6-02: 큰 원장의 양보 경로 — 시작·취소(더 새 동기화)·입력 변경으로 버림 횟수와 마지막 결과
    dsCfg: dsCfgStatus(), // v2.700: 데이터스토어 운영 속성 캐시
    clusterCfg: clusterCfgStatus(), // v2.701: 클러스터 HA·DRS 캐시
    hostCfg: hostCfgStatus(), // v2.699: 호스트 구성 캐시(vCenter 별 개수·마지막 갱신·오류)
    contention: contentionStatus(), // v2.706(C2·C3): CPU 경합·디스크 지연 캐시(vCenter 별 개수·마지막 갱신·없는 카운터)
    vmCfg: vmCfgStatus(), // v2.697(B10): VM 구성 속성·장치 목록 캐시(vCenter 별 개수·마지막 갱신·오류 — 자격증명 없음)
    refreshing: store._refreshing === true,
    intervalMs: config.pollIntervalMs,
    counts,
    truncated: all.length > MAX,
    omitted: Math.max(0, all.length - MAX),
    vcenters: all.slice(0, MAX).map((vc) => ({
      id: vc.id, name: vc.name || '', status: vc.status || 'ok',
      hosts: haveArrays ? (hostN.get(vc.id) || 0) : null,   // 배열 자체가 없으면 '모름'(null) — 0 을 지어내지 않는다
      vms: haveArrays ? (vmN.get(vc.id) || 0) : null,
      mock: vc.mock === true,
      // v2.607 RECENT2607-08: collectMode 는 등록부 축(site/direct)만 — REST 폴백 표지(collectSource:'rest')가 여기로 새면
      //   화면 '수집 방식' 칸에 'rest' 가 찍혔다. REST 여부는 collectSource 로 따로 싣는다.
      collectMode: vc.collectMode === 'site' || vc.collectSource === 'site' ? 'site' : 'direct',
      collectSource: vc.collectSource === 'rest' || vc.collectMethod === 'rest' ? 'rest' : '',
      error: vc.error || '', code: vc.code || '', hint: vc.hint || '',
    })),
  };
}

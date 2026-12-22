/**
 * Glue between the iDRAC registry (which server maps to which ESXi host) and the
 * power-sample DB. Provides host-name → power lookups for the API and the
 * snapshot overlay.
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { loadRegistry, loadRegistryShared, matchKeys } from './registry.js';
import { getDb } from './db.js';
import { allOmeDevices, dbKey, clearOmeExcept } from './omeCache.js';
import { getInventory } from './invCache.js';
import { createNameClaims } from './sameBox.js';   // 이름이 같은 두 서버를 같은 장비로 볼 것인가
import { remotePowerByHost, remotePowerEntries, remoteHostConflicts, clearStaleRemote } from '../collector/state.js';
import { loadCollectors } from '../collector/registry.js';
import { loadPowerSettings } from './powerSettings.js';
import { createYielder } from '../util/timeSlice.js';   // v3.80 3차: 전력 합계 루프 사이 양보

/** vCenter 호스트 전력 샘플의 안정적 DB/측정 키(현재값·시계열이 같은 키를 쓰도록). */
export function vcPowerKey(vcenterId, hostName) {
  return `vc:${String(vcenterId || '').trim().toLowerCase()}:${String(hostName || '').trim().toLowerCase()}`;
}

/**
 * v2.733(점검 3회차 C2-02): vCenter 추정 전력(host.powerWatts)을 **'지금 값' 으로 쓰지 않을** 호스트의 사유(순수).
 *   스냅샷은 읽지 못한 vCenter(연결 실패 이월 LASTGOOD · 위임 push 낡음 · 점검중)의 호스트를 직전 값 그대로 서빙한다.
 *   그 powerWatts 를 ts=now 로 적재·합산하면 장애 구간에 몇 시간 전 값이 '측정 전력' 의 평탄선·합계가 된다
 *   (v2.620 SRV2620-03 지표 샘플러 · v2.583 #30 엣지 전력 신선도 컷의 vCenter 추정 전력 누락).
 *   · `unread` — `metrics/unreadVcenters.js unreadVcenterReasons(snap)` 결과(판정은 그 함수 하나 — 여기서 복제하지 않는다).
 *   · `hostReadable` — `store.usageReadable`(끊긴·무응답 호스트의 센서 값은 마지막 값이다). 이 모듈은 store 를 import 할 수 없어
 *     (store → idrac/service — 순환) 호출부가 넘긴다.
 * @returns {'maintenance'|'unreachable'|'stale'|'host-unread'|null}
 */
export function vcPowerSkipReason(h, { unread = null, hostReadable = null } = {}) {
  if (!h || typeof h !== 'object') return null;
  const r = unread && typeof unread.get === 'function' ? unread.get(String(h.vcenterId ?? '')) : null;
  if (r) return r;
  if (typeof hostReadable === 'function' && !hostReadable(h)) return 'host-unread';
  return null;
}

/**
 * v2.733(C2-02): 적재·합산에서 뺀 vCenter 추정 전력 — **전력 값이 있는 호스트만** 센다(값이 없던 호스트는 뺀 것이 아니다).
 *   화면·응답이 '측정 대수에서 빠진 것' 을 말하게 한다(조용히 줄이면 '전력 감소' 로 읽힌다). 와트는 싣지 않는다 — 지금 값이 아니다.
 * @returns {{ hosts:number, vcenters:number, byReason:Record<string,number> }}
 */
export function vcPowerSkippedOf(hosts, opts = {}) {
  const out = { hosts: 0, vcenters: 0, byReason: {} };
  const vcs = new Set();
  for (const h of Array.isArray(hosts) ? hosts : []) {
    if (!h || typeof h !== 'object') continue;
    const w = Number(h.powerWatts);
    if (!Number.isFinite(w) || w <= 0) continue;
    const r = vcPowerSkipReason(h, opts);
    if (!r) continue;
    out.hosts += 1;
    out.byReason[r] = (out.byReason[r] || 0) + 1;
    vcs.add(String(h.vcenterId ?? ''));
  }
  out.vcenters = vcs.size;
  return out;
}

// 서버의 모델/서비스태그를 인벤토리(Redfish)·레지스트리에서 최선의 값으로 해석.
function serverIdentity(serverId, entry) {
  const inv = getInventory(serverId);
  const model = (inv?.system?.model || '').trim();
  const serviceTag = (inv?.system?.serviceTag || entry?.serviceTag || '').trim();
  return { model, serviceTag };
}

const norm = (s) => String(s || '').trim().toLowerCase();

/**
 * Find an OME-discovered device matching an ESXi host name (serviceTag/name).
 * v2.742(감사 AUTHZ-01): `accept(cand)` 가 있으면 그것이 참인 장비만 고른다(범위 계정 — cand 는 { id, name, serviceTag, vcenterId }).
 */
function findOmeDeviceForHost(hostName, accept = null) {
  const key = norm(hostName);
  if (!key) return null;
  const omeVc = accept ? new Map(loadRegistry().filter((s) => s.type === 'ome').map((s) => [s.id, String(s.vcenterId || '')])) : null;
  for (const { entryId, device } of allOmeDevices()) {
    if (norm(device.serviceTag) !== key && norm(device.name) !== key) continue;
    if (accept && !accept({ id: dbKey(entryId, device), name: device.name, serviceTag: device.serviceTag || '', vcenterId: omeVc.get(entryId) || '' })) continue;
    return { entryId, device };
  }
  return null;
}

/**
 * registry entry (iDRAC-direct) that owns a given ESXi host name.
 * v2.742(감사 AUTHZ-01): `accept(s)` 가 있으면 그것이 참인 첫 서버(범위 계정은 이름이 같은 **범위 안** 서버) — 없으면 예전 그대로 첫 일치.
 */
export function findServerForHost(hostName, accept = null) {
  if (!hostName) return null;
  const key = norm(hostName);
  for (const s of loadRegistry()) {
    if (s.type === 'ome') continue; // OME hosts resolve via discovered devices
    if (!matchKeys(s).includes(key)) continue;
    if (accept && !accept(s)) continue;
    return s;
  }
  return null;
}

/**
 * Locally-collected power only (this instance's iDRAC-direct + OME). Used both
 * for the local overlay and for the collector-agent export.
 * Map<hostLower, { watts, ts, serverId, serverName }>.
 */
export async function localPowerByHostName() {
  const db = await getDb();
  const latest = db.latestAll(); // Map<serverId, {watts, ts}>
  const out = new Map();

  // iDRAC-direct entries: match by registry keys. (serviceTag/model을 함께 실어 중앙 dedup·표시에 사용)
  for (const s of loadRegistryShared()) {   // v3.80: 읽기만 한다 — 얼린 공유본(복사 없음)
    if (s.type === 'ome') continue;
    // v2.583 감사 #30: 엣지 export 도 중앙 직접 경로와 같은 기준 — 비활성 서버의 마지막 샘플은 '현재 전력' 이 아니다.
    if (s.enabled === false) continue;
    const sample = latest.get(s.id);
    if (!sample) continue;
    const { model, serviceTag } = serverIdentity(s.id, s);
    for (const key of matchKeys(s)) {
      out.set(key, { watts: sample.watts, ts: sample.ts, serverId: s.id, serverName: s.name, serviceTag, model });
    }
  }

  // OME-discovered devices: match by serviceTag/name.
  for (const { entryId, at, device } of allOmeDevices()) {
    if (device.watts == null) continue;
    const sample = latest.get(dbKey(entryId, device)) || { watts: device.watts, ts: at };
    for (const k of [norm(device.serviceTag), norm(device.name)]) {
      if (k) out.set(k, { watts: sample.watts, ts: sample.ts, serverId: dbKey(entryId, device), serverName: device.name, serviceTag: device.serviceTag || '', model: (device.model || '').trim() });
    }
  }
  return out;
}

/**
 * Map of lower-cased ESXi host name -> latest power sample for the dashboard,
 * merging locally-collected power with power pulled from remote collector
 * agents (most recent timestamp wins per host).
 */
export async function latestPowerByHostName() {
  const out = await localPowerByHostName();
  for (const [host, r] of remotePowerByHost()) {
    const cur = out.get(host);
    if (!cur || (r.ts || 0) > (cur.ts || 0)) {
      out.set(host, { watts: r.watts, ts: r.ts, serverId: `remote:${r.collectorId}`, serverName: r.serverName, datacenter: r.datacenter });
    }
  }
  return out;
}

/**
 * 등록된 '모든' 서버의 최신 측정 전력(서버 단위, serverId로 중복 제거).
 * iDRAC-직접 + OME 장비 + 원격 수집서버를 포함한다. ESXi 호스트 인벤토리와 매핑되지 않은
 * 서버도 그대로 포함하므로(예: 호스트명이 인벤토리와 다른 경우), 측정된 실제 소비전력 합계가
 * 매핑 여부와 무관하게 집계된다. 각 항목의 host는 매핑 기준 이름(인벤토리 매칭 시도용).
 * 반환 [{ serverId, serverName, watts, ts, host, source }].
 */
// v2.733(C2-02): unread·hostReadable 을 주면 읽지 못한 vCenter·호스트의 vCenter 추정 전력을 넣지 않는다(vcPowerSkipReason).
//   주지 않으면 예전 그대로다(호출부가 스냅샷으로 판정 입력을 넘긴다 — store.js·routes/insights.js·overviewCards·fleetInventory).
// v3.74.1 physicalOut(선택 — 객체를 넘기면 채운다): **물리 출처(iDRAC · OME · 원격)끼리만** 중복 제거한 '현재 전력' 대수 { idrac, ome, remote }
//   + remoteFresh(Map 수집 서버 id → 신선한 원격 항목 수 · 중복 제거 전 — 아래 설명).
//   (폴 대상 · 수집 서버 수는 여기서 세지 않는다 — health/powerEvidence.js 가 폴러 · puller 와 같은 판정 함수로 값보다 먼저 센다.)
//   vcenterFirst 목록에서는 ESXi 를 받치는 물리 서버가 vCenter 추정 항목에 밀려 빠지므로(아래 dedup) 반환 목록의 source 로 세면
//   물리 대수가 줄어든다 — 그래서 같은 후보 · 같은 순서를 별도 추적기로 한 번 더 판정한다(물리만 부른 결과와 같다 · 추가 I/O 없음).
//   반환 목록은 이 인자와 무관하게 예전과 같다(test/healthPowerRow3741.test.js 가 대조). 소비처: store.overlayIdracPower → 서비스 점검 '전력 수집' 행.
export async function allMeasuredPower({ hosts = [], vcenterFirst = false, unread = null, hostReadable = null, physicalOut = null } = {}) {
  const db = await getDb();
  const latest = db.latestAll(); // Map<serverId,{watts,ts}>
  const out = [];
  // serverId 또는 물리 식별자(서비스태그/호스트)가 이미 집계됐으면 false — 같은 물리 서버가 여러 소스(iDRAC/OME/원격)로
  // 중복 집계되어 서버 수·전력 합이 부풀려지는 것을 방지.
  const reg = loadRegistryShared(); const remote = remotePowerEntries();
  const known = [...reg.filter((s) => s.type !== 'ome').map((s) => ({ source: 'idrac', serviceTag: serverIdentity(s.id, s).serviceTag })), ...remote.map((r) => ({ source: 'remote', collectorId: r.collectorId, serviceTag: r.serviceTag }))];
  const dedupTracker = () => {
    const seen = new Set();        // serverId 중복 방지
    const seenTag = new Set();     // 물리 식별자 중복 방지 — 서비스 태그
    const names = createNameClaims(known);   // 이름(호스트명 · 주소) — 태그가 다른 두 서버는 이름이 같아도 다른 장비다(sameBox.js). 값을 보내지 않은 서버의 태그도 알려 준다(누가 값을 보내느냐로 대수가 바뀌지 않게)
    return (entry, serviceTag, hostNames) => {
      if (seen.has(entry.serverId)) return false;
      const st = norm(serviceTag);
      const hosts = [...new Set((hostNames || []).map(norm).filter(Boolean))];
      const who = { ...entry, serviceTag };
      if (names.same(hosts, who) || (st && seenTag.has(st))) return false; // 다른 소스로 이미 집계된 동일 서버
      seen.add(entry.serverId);
      if (st) seenTag.add(st);
      names.add(hosts, who);
      return true;
    };
  };
  const mainTrack = dedupTracker();
  const phys = physicalOut && typeof physicalOut === 'object' ? physicalOut : null;
  const physTrack = phys ? dedupTracker() : null;
  // remoteFresh(v3.74.1 반증 4회차): 수집 서버별 **신선한** 원격 전력 항목 수 — 물리 중복 제거 **전**(같은 서버를 중앙 iDRAC 으로도 폴하면 그 엣지 값은
  //   위 dedup 으로 빠지지만, '그 엣지가 값을 보내는가' 는 참이다). 서비스 점검 '전력 수집' 행이 '보낸다던 수집기의 값이 신선한가' 를 수집기마다 본다.
  if (phys) Object.assign(phys, { idrac: 0, ome: 0, remote: 0, remoteFresh: new Map() });
  // entry를 추가하되, 이미 집계된 서버면 건너뛴다(mainTrack).
  const tryAdd = (entry, serviceTag, hostNames) => {
    if (mainTrack(entry, serviceTag, hostNames)) out.push(entry);
  };
  // 물리 후보 — physicalOut 이 있으면 물리끼리만의 dedup 으로 먼저 센 뒤(반환 목록과 무관) 원래대로 tryAdd 한다.
  const tryAddPhysical = (entry, serviceTag, hostNames) => {
    if (physTrack && physTrack(entry, serviceTag, hostNames) && phys[entry.source] != null) phys[entry.source]++;
    tryAdd(entry, serviceTag, hostNames);
  };

  // '현재 전력'으로 인정할 샘플의 신선도 컷오프(v2.287, 확정 버그 #13). 폴러(poller.js)는
  // enabled!==false 만 폴링하므로 비활성 서버의 마지막 샘플은 retention prune(기본 90일)까지
  // latest 에 남아 '현재값'으로 계속 합산됐다. 비활성 서버를 제외하고, 활성이라도 오래된(예: 폴
  // 주기 수십 배) 샘플은 '현재'가 아니므로 뺀다. 기본 2시간(POWER_CURRENT_STALE_MS 로 조정).
  const POWER_STALE_MS = envPositive(process.env.POWER_CURRENT_STALE_MS, 2 * 3_600_000);
  const nowTs = Date.now();
  // 물리 실측 소스(iDRAC 직접 + OME 장비 + 원격 수집기).
  // v3.80(2026-12-04 멈춤 프로파일 기동 94~96초): 등록부를 세 번 통째로 복사했다(데모 한 번 약 20~35ms) — 이 함수는 항목을 읽기만 하므로 얼린 공유본 하나(위 reg).
  // v3.80 3차(2026-12-04 멈춤 표본 — 데모 31.8초 identKeys · tryAddPhysical 안에서 209~251ms): 등록부 · OME 디바이스 · 원격 항목 · vCenter 호스트를
  //   한 동기 덩어리로 돌았다. 항목 사이에 시간 기준으로 양보한다 — 입력은 모두 이 호출이 잡은 사본(얼린 등록부 · latestAll 새 Map · allOmeDevices 배열 ·
  //   remotePowerEntries 배열 · 충돌 목록)이라 양보 중 바뀌어도 결과는 같다(중복 제거 순서도 그대로).
  const y = createYielder(15);
  const addPhysical = async () => {
    for (const s of reg) {
      await y();
      if (s.type === 'ome') continue;
      if (s.enabled === false) continue; // 비활성 서버는 폴링 대상이 아니라 '현재 전력'에서 제외
      const sample = latest.get(s.id);
      if (!sample || sample.watts == null || !Number.isFinite(sample.watts)) continue;
      if (sample.ts && (nowTs - sample.ts) > POWER_STALE_MS) continue; // 오래된 샘플은 '현재'가 아님(무응답/장기 정지)
      const { model, serviceTag } = serverIdentity(s.id, s);
      const hostNames = matchKeys(s);                  // 출력/귀속용(표시이름·태그 별칭 포함)
      // dedup 식별은 '실제 호스트명/IP'만 사용(표시 이름은 사용자가 임의 지정 가능 → 충돌로 오드롭 방지).
      const dedupHosts = [...(s.hostNames || []), s.host].filter(Boolean);
      tryAddPhysical({ serverId: s.id, serverName: s.name, watts: sample.watts, ts: sample.ts, host: norm(s.host || hostNames[0] || s.name), hostNames, model, serviceTag, vcenterId: s.vcenterId || '', datacenterId: s.datacenterId || '', source: 'idrac' }, serviceTag, dedupHosts);
    }
    // OME 연결의 소속 법인 → 그 연결이 발견한 디바이스가 상속(전력 귀속을 PowerMap/FinOps/플릿이 공유).
    const omeEntryVc = new Map(reg.filter((s) => s.type === 'ome' && s.vcenterId).map((s) => [s.id, s.vcenterId]));
    // v2.622(감사 DATA-01): OME 도 iDRAC·원격과 같은 두 규칙을 따른다 — ① 비활성(enabled:false) OME 연결의 디바이스는 제외
    //   ② 신선도 컷(POWER_STALE_MS). 폴러는 비활성·실패 OME 를 다시 읽지 않아 omeCache 에 옛 디바이스·at 이 남는데, 이 루프만
    //   두 검사가 없어 며칠 전 값이 FinOps·PowerMap·플릿의 '현재 W' 로 계속 합산됐다(v2.287 #13·v2.583 #30 의 형제 누락).
    const omeDisabled = new Set(reg.filter((s) => s.type === 'ome' && s.enabled === false).map((s) => s.id));
    for (const { entryId, at, device } of allOmeDevices()) {
      await y();
      if (device.watts == null) continue;
      if (omeDisabled.has(entryId)) continue;
      const key = dbKey(entryId, device);
      const sample = latest.get(key) || { watts: device.watts, ts: at };
      if (sample.watts == null || !Number.isFinite(sample.watts)) continue;
      const sampleTs = sample.ts ?? at;
      if (sampleTs && (nowTs - sampleTs) > POWER_STALE_MS) continue;
      const st = norm(device.serviceTag);
      const hostNames = [st, norm(device.name)].filter(Boolean);
      // OME 식별: 서비스태그 + 호스트명 모두 dedup 키로(서비스태그 없는 iDRAC과 같은 박스도 이름으로 dedup).
      const dedupHosts = [device.serviceTag, device.name].filter(Boolean);
      tryAddPhysical({ serverId: key, serverName: device.name, watts: sample.watts, ts: sample.ts, host: st || norm(device.name), hostNames, model: (device.model || '').trim(), serviceTag: device.serviceTag || '', vcenterId: omeEntryVc.get(entryId) || '', source: 'ome' }, device.serviceTag, dedupHosts);
    }
    const seenRemoteOrigin = new Set(); // 같은 수집기의 동일 서버(여러 별칭 보고)를 한 번만 집계
    // v2.605(CEN2605-03): 법인별 항목을 전부 본다 — 같은 호스트명을 두 법인이 보고하면 **둘 다** 다른 서버다. 그 호스트는
    //   호스트명으로 중복 제거하지 않는다(h:esx01 로 묶으면 한 법인 서버가 다시 빠진다) — 서비스태그로만 묶는다.
    const conflictHosts = new Set(remoteHostConflicts({ now: nowTs, staleMs: POWER_STALE_MS }).map((x) => x.host)); // v2.606 RECENT2606-02: 신선한 항목끼리만
    for (const r of remote) {
      await y();
      const host = r.host;
      if (r.watts == null || !Number.isFinite(r.watts)) continue;
      // v2.583 감사 #30: 위임(엣지) 전력도 v2.287 #13 의 신선도 컷을 따른다. 엣지가 죽으면 puller 는 직전 값을
      //   지우지 않으므로(실패 시 보존) 그 법인의 마지막 샘플이 **무기한** '현재 전력' 으로 합산됐다.
      if (r.ts && (nowTs - r.ts) > POWER_STALE_MS) continue;
      // 출처 서버 식별: serverId가 있으면 그 기준으로 중복 제거(구버전 수집기의 별칭 중복 행 흡수).
      if (r.serverId != null) {
        const origin = `${r.collectorId}:${r.serverId}`;
        if (seenRemoteOrigin.has(origin)) continue;
        seenRemoteOrigin.add(origin);
      }
      if (phys) { const cid = String(r.collectorId ?? ''); phys.remoteFresh.set(cid, (phys.remoteFresh.get(cid) || 0) + 1); }
      const id = `remote:${r.collectorId}:${r.serverId != null ? r.serverId : host}`;
      const hostNames = [norm(host)];
      tryAddPhysical({ serverId: id, serverName: r.serverName || host, watts: r.watts, ts: r.ts, host: norm(host), hostNames, model: (r.model || '').trim(), serviceTag: r.serviceTag || '', vcenterId: r.vcenterId || '', datacenterId: r.datacenterId || '', collectorId: r.collectorId || '', datacenterLabel: r.datacenter || '', source: 'remote', dbKey: r.dbKey || `rmt:${norm(host)}`, ...(conflictHosts.has(host) ? { hostConflict: true } : {}) }, r.serviceTag, conflictHosts.has(host) ? [] : [host].filter(Boolean));
    }
  };

  // vCenter PerformanceManager로 수집한 ESXi 호스트 전력(host.powerWatts).
  const addVcenter = async () => {
    if (loadPowerSettings().includeVcenterPower === false) return;
    const now = Date.now();
    for (const h of [...(hosts || [])]) {   // 사본 — 양보하는 동안 호출부 배열이 바뀌어도 이 합계는 한 시점
      await y();
      const w = Number(h.powerWatts);
      if (!Number.isFinite(w) || w <= 0) continue;
      if (vcPowerSkipReason(h, { unread, hostReadable })) continue; // v2.733(C2-02): 지금 값이 아니다(위 함수 주석)
      const name = norm(h.name);
      const id = vcPowerKey(h.vcenterId, h.name);
      const hostNames = [name, norm(h.serviceTag)].filter(Boolean);
      tryAdd({ serverId: id, serverName: h.name, watts: w, ts: now, host: name, hostNames, model: (h.model || '').trim(), serviceTag: h.serviceTag || '', vcenterId: h.vcenterId || '', source: 'vcenter' }, h.serviceTag, [h.name].filter(Boolean));
    }
  };

  // 소스 우선순위(먼저 추가된 소스가 dedup에서 이김):
  //  - 기본(iDRAC 우선): 물리 실측을 먼저 → 같은 박스의 vCenter 추정은 dedup으로 스킵. iDRAC 메뉴/물리 집계용.
  //  - vcenterFirst(호스트=vCenter 추정): vCenter 호스트를 먼저 → 매칭된 Dell 호스트는 vCenter 값으로,
  //    iDRAC은 매칭 안 되는 '베어메탈'만 채운다. Overview/FinOps 등 메인 전력이 iDRAC을 호스트에 섞지 않게.
  if (vcenterFirst) { await addVcenter(); await addPhysical(); }
  else { await addPhysical(); await addVcenter(); }
  return out;
}

// (v2.292 죽은 코드 정리) vcenterPowerCheck 제거 — 'vCenter 전력 수집 점검' UI(IdracAdmin vcCheck
// 모달)가 화면 단순화(v2.69.1) 때 사라진 뒤 라우트/화면 소비자 없이 단위테스트만 남아 있었다
// (2차 모듈화 감사에서 확인, 저장소 전체 grep 소비자 0). 필요하면 git 이력에서 복원할 것.

/**
 * '전력 보고' 수가 등록 서버 수보다 많은 이유를 소스별로 정확히 분해한다.
 * allMeasuredPower()의 각 항목 source(idrac/ome/remote)별 집계 + OME 연결별 디바이스 수 +
 * 수집서버별 원격 호스트 수 + 각 소스가 현재 '등록'돼 있는지(=정상) 여부를 반환한다.
 * 이걸로 "916대가 OME 'X'에서 온다 / 원격 수집기 'Y'에서 온다"를 화면에서 바로 확인할 수 있다.
 * { total, bySource, registeredIdrac, ome:{...}, remote:{...} }.
 */
export async function measuredPowerBreakdown({ hosts = [] } = {}) {
  const measured = await allMeasuredPower({ hosts });
  const bySource = { idrac: 0, ome: 0, remote: 0, vcenter: 0 };
  for (const m of measured) { if (bySource[m.source] != null) bySource[m.source]++; }

  const reg = loadRegistry();
  const registeredOme = new Map(reg.filter((s) => s.type === 'ome').map((s) => [s.id, s]));
  const registeredIdrac = reg.filter((s) => s.type !== 'ome').length;

  // OME 연결별: 캐시에 들어있는 디바이스 수 + 전력 보고(watts!=null) 수 + 등록 여부.
  const omeByEntry = new Map(); // entryId -> { devices, measured }
  for (const { entryId, device } of allOmeDevices()) {
    const e = omeByEntry.get(entryId) || { devices: 0, measured: 0 };
    e.devices++; if (device.watts != null) e.measured++;
    omeByEntry.set(entryId, e);
  }
  const omeEntries = [...omeByEntry.entries()].map(([entryId, v]) => ({
    entryId, name: registeredOme.get(entryId)?.name || entryId,
    registered: registeredOme.has(entryId), devices: v.devices, measured: v.measured,
  })).sort((a, z) => z.measured - a.measured);

  // 수집서버별: 원격 호스트 수 + 등록 여부.
  const activeCollectors = new Map(loadCollectors().map((c) => [c.id, c]));
  const remoteByCol = new Map(); // collectorId -> hosts
  for (const r of remotePowerEntries()) remoteByCol.set(r.collectorId, (remoteByCol.get(r.collectorId) || 0) + 1);
  const collectors = [...remoteByCol.entries()].map(([collectorId, hosts]) => ({
    collectorId, name: activeCollectors.get(collectorId)?.name || collectorId,
    registered: activeCollectors.has(collectorId), hosts,
    vcenterId: activeCollectors.get(collectorId)?.vcenterId || '', // 귀속 vCenter(미지정 시 미매핑)
  })).sort((a, z) => z.hosts - a.hosts);

  return {
    total: measured.length, bySource, registeredIdrac,
    ome: { entries: omeEntries, cachedEntries: omeByEntry.size, cachedDevices: allOmeDevices().length },
    remote: { collectors, hosts: remotePowerEntries().length, hostConflicts: remoteHostConflicts() },
  };
}

/**
 * 오류/고아 전력 데이터 정리 — '전력 보고' 수가 등록 서버 수보다 비정상적으로 많을 때 사용.
 * mode='stale'(기본): 등록 해제된 소스만 정리한다.
 *   (1) 제거된 OME의 디바이스 캐시, (2) 등록 해제된 수집서버가 남긴 원격 호스트(in-memory),
 *   (3) 현재 활성 소스(등록 iDRAC·활성 OME 디바이스·활성 원격 호스트)에 속하지 않는 전력 DB 행.
 *   활성(등록) 소스는 보존한다.
 * mode='all'(강제): 등록 여부와 무관하게 OME 디바이스 캐시 전체 + 원격 호스트 전체를 비우고,
 *   전력 DB에서 등록 iDRAC 외의 모든 행을 삭제한다. (등록된 OME/수집기가 있으면 다음 폴링에
 *   다시 채워질 수 있음 — 그 경우 출처가 '실데이터'라는 뜻이며, 영구 제거하려면 해당 OME/수집기
 *   등록을 삭제해야 한다.) Returns { mode, dbRemoved, omeCleared, remoteCleared, activeKept }.
 */
export async function purgeStalePower(opts = {}) {
  const mode = opts.mode === 'all' ? 'all' : 'stale';
  const reg = loadRegistry();
  const omeEntryIds = new Set(reg.filter((s) => s.type === 'ome').map((s) => s.id));
  const idracIds = new Set(reg.filter((s) => s.type !== 'ome').map((s) => s.id));
  // 1) OME 캐시 비우기, 2) 원격 호스트 비우기 — mode='all'이면 등록된 것도 모두 비운다.
  const omeCleared = clearOmeExcept(mode === 'all' ? new Set() : omeEntryIds);
  const activeCollectors = new Set(mode === 'all' ? [] : loadCollectors().map((c) => c.id));
  const remoteCleared = clearStaleRemote(activeCollectors);
  // 3) 전력 DB에서 보존 대상이 아닌 server_id 삭제.
  const active = new Set(idracIds); // 등록 iDRAC은 항상 보존
  if (mode !== 'all') {
    for (const { entryId, device } of allOmeDevices()) active.add(dbKey(entryId, device)); // 잔여 활성 OME 디바이스 키
    for (const r of remotePowerEntries()) active.add(r.dbKey || `rmt:${r.host}`);            // 잔여 활성 원격 호스트 키(v2.605: 법인 축 키 포함)
  }
  let dbRemoved = 0;
  try {
    const db = await getDb();
    if (db.serverIds && db.deleteServers) {
      // stale 모드는 '등록 해제된 소스만' 정리하고 활성 소스는 보존해야 한다. vCenter 호스트 전력
      // (vc:* 키)은 iDRAC/OME/원격 '등록'과 무관하게 vCenter 폴이 적재하는 활성 시계열이므로,
      // active 집합에 없더라도 stale 모드에서는 삭제하지 않는다(대시보드 24h 통계 소실 방지).
      const orphans = db.serverIds().filter((id) => !active.has(id) && (mode === 'all' || !String(id).startsWith('vc:')));
      dbRemoved = await db.deleteServers(orphans); // v2.605(DB2605-02): 청크·양보(비동기)
      // (v2.292) aggCache.clear() 제거 — 캐시 자체가 buildPowerDashboard(죽은 코드)와 함께 삭제됨.
    }
  } catch { /* best effort */ }
  return { mode, dbRemoved, omeCleared, remoteCleared, activeKept: active.size };
}

// (v2.292 죽은 코드 정리) buildPowerDashboard + aggCache(60초 집계 캐시) 제거 — 소비 라우트
// (/admin/idrac/power-dashboard)가 v2.73 에서 삭제된 뒤 저장소 전체에 소비자가 없었다(2차
// 모듈화 감사 발견 → grep 재검증 완료). DB 읽기 경로(db.statsSince/bucketsSince — power_hourly
// 시간당 롤업)는 단위테스트(idracPowerStats·vcenterPower)가 소비하는 검증된 인프라라 유지한다 —
// 전력 대시보드를 재도입하면 그 API 위에 다시 조립할 것(git 이력의 이 함수 참조).
// ⚠ 루트 CLAUDE.md '전력 대시보드 24h 집계는 60초 캐시(aggCache)' 항목은 이제 낡은 서술이다.

/**
 * 서비스태그(정규화) → 최신 전력 샘플. ESXi 호스트의 서비스태그와 대조해, 호스트명이 달라도
 * Dell 서버 전력을 호스트에 귀속할 수 있게 한다(이름 매칭 실패 보완).
 * Map<serviceTagLower, { watts, ts, serverName }>.
 */
export async function latestPowerByServiceTag() {
  const out = new Map();
  for (const m of await allMeasuredPower()) {
    const t = norm(m.serviceTag);
    if (!t) continue;
    const cur = out.get(t);
    if (!cur || (m.ts || 0) > (cur.ts || 0)) out.set(t, { watts: m.watts, ts: m.ts, serverName: m.serverName });
  }
  return out;
}

/** Detailed power for one host: current reading + history series + server info. */
export async function hostPower(hostName, { hours = 24, limit = 1000, serviceTag = '', accept = null, acceptRemote = null } = {}) {
  const db = await getDb();
  const since = Date.now() - hours * 3600_000;
  // v2.742(감사 AUTHZ-01): 범위 계정이면 라우트가 accept(iDRAC·OME 서버)·acceptRemote(엣지 보고 항목)를 준다 — 이름이 같은 **다른 법인**
  //   서버를 고르지 않는다(예전에는 이름이 맞는 첫 서버·가장 최근 엣지 항목을 귀속 확인 없이 돌려줬다). 둘 다 없으면 예전 동작 그대로다.
  //   accept 만 오고 acceptRemote 가 없으면 엣지 항목은 받지 않는다(닫는 쪽).
  const scoped = typeof accept === 'function';
  const remoteOk = (r) => (!scoped ? true : (typeof acceptRemote === 'function' && acceptRemote(r)));

  // 1) iDRAC-direct
  const server = findServerForHost(hostName, scoped ? accept : null);
  if (server) {
    const latest = db.latest(server.id);
    return {
      matched: true,
      source: 'idrac',
      server: { id: server.id, name: server.name, host: server.host, serviceTag: server.serviceTag, enabled: server.enabled },
      current: latest ? { watts: latest.watts, ts: latest.ts } : null,
      history: db.history(server.id, since, limit),
      info: getInventory(server.id),
    };
  }

  // 2) OME-discovered device
  const ome = findOmeDeviceForHost(hostName, scoped ? accept : null);
  if (ome) {
    const key = dbKey(ome.entryId, ome.device);
    const latest = db.latest(key) || (ome.device.watts != null ? { watts: ome.device.watts, ts: Date.now() } : null);
    return {
      matched: true,
      source: 'ome',
      server: { id: key, name: ome.device.name, host: '(via OME)', serviceTag: ome.device.serviceTag, model: ome.device.model, enabled: true },
      current: latest ? { watts: latest.watts, ts: latest.ts } : null,
      history: db.history(key, since, limit),
      // OME devices expose basic identity; full Redfish inventory is iDRAC-only.
      info: { system: { model: ome.device.model, serviceTag: ome.device.serviceTag, powerState: ome.device.powerState } },
    };
  }

  // 3) remote collector agent (another datacenter)
  //   v2.742(AUTHZ-01): 범위 계정은 법인 축 없는 '호스트명 → 가장 최근 항목' 보기를 쓰지 않는다 — 받을 수 있는 항목(그 호스트를 수집한
  //   엣지) 중 가장 최근 것만.
  let r = null;
  if (!scoped) r = remotePowerByHost().get(norm(hostName));
  else {
    const key = norm(hostName);
    for (const x of remotePowerEntries()) {
      if (x.host !== key || !remoteOk(x)) continue;
      if (!r || (Number(x.ts) || 0) > (Number(r.ts) || 0)) r = x;
    }
  }
  if (r) {
    return {
      matched: true,
      source: 'remote',
      server: { id: `remote:${r.collectorId}`, name: r.serverName || hostName, host: `(수집서버 ${r.datacenter || r.collectorId})`, datacenter: r.datacenter, enabled: true },
      current: r.watts != null ? { watts: r.watts, ts: r.ts } : null,
      history: db.history(r.dbKey || `rmt:${norm(hostName)}`, since, limit), // v2.605: 충돌 호스트는 법인 축 키
    };
  }

  // 4) 서비스태그 폴백 — 호스트명이 iDRAC 등록명과 달라도(FQDN↔짧은이름·스캔 등록 등) ESXi
  //    호스트의 Dell 서비스태그로 측정 전력을 귀속한다. 호스트 상세 요약의 'iDRAC 실측'(store.js
  //    overlayIdracPower의 byTag 경로)과 동일 기준 — 요약엔 값이 뜨는데 이 패널만 '매핑 없음'으로
  //    나오던 불일치를 제거한다. name 매칭이 모두 실패한 경우에만 시도.
  const tag = norm(serviceTag);
  if (tag) {
    for (const m of await allMeasuredPower()) {
      if (norm(m.serviceTag) !== tag) continue;
      // v2.742(AUTHZ-01): 범위 계정은 귀속을 다시 본다(엣지 항목은 담당 엣지 것만, 그 밖은 accept).
      if (scoped && (m.source === 'remote' ? !remoteOk(m) : !accept({ id: m.serverId, name: m.serverName, serviceTag: m.serviceTag || '', vcenterId: m.vcenterId || '' }))) continue;
      // ⚠ 회귀 방지(v2.286, 확정 버그 #12): 원격(remote/edge) 전력은 DB에 'rmt:<host>' 키로
      // 적재되는데(collector/puller.js), measured.serverId 는 'remote:<collectorId>:...' 형식이라
      // 그대로 조회하면 항상 miss → 추이 그래프가 빈 점선이 됐다(현재값은 m.watts 인메모리 폴백으로
      // 떠서 '현재만 있고 이력 없음'이 됐음). 이름 매칭 분기(432행)·전력 대시보드(340행)와 동일하게
      // 원격이면 rmt: 키로 조회한다.
      const powerKey = (m.source === 'remote' && m.host) ? (m.dbKey || `rmt:${norm(m.host)}`) : m.serverId;
      const latest = db.latest(powerKey) || (m.watts != null ? { watts: m.watts, ts: m.ts } : null);
      return {
        matched: true,
        source: m.source || 'idrac',
        matchedBy: 'serviceTag',
        server: { id: m.serverId, name: m.serverName || hostName, host: m.host ? String(m.host) : '', serviceTag: m.serviceTag || '', model: m.model || '', enabled: true },
        current: latest ? { watts: latest.watts, ts: latest.ts } : null,
        history: db.history(powerKey, since, limit),
        info: getInventory(m.serverId),
      };
    }
  }

  return { matched: false };
}

/**
 * Remote (edge-collected) iDRAC server inventory, pulled from collector agents'
 * /api/collector/export (the `servers` field). Keyed by collectorId so each
 * successful pull REPLACES that collector's set (a failed pull keeps the last
 * good snapshot — never wiped on error).
 *
 * Why: delegated (agent) datacenter scans register iDRACs into the EDGE agent's
 * local registry — the central never sees them. Only power flowed back before
 * (collector power pull). This store carries the edge's server list + compact
 * hardware inventory so the central "서버 분석" views (법인별 서버 정보 / 하드웨어
 * 집계 / GPU / BIOS·iDRAC 버전) can merge delegated-datacenter servers too.
 *
 * In-memory only (rebuilt on next pull, ≤ pull interval). O(N) per collector.
 */

import { envPositive } from '../util/envNumber.js';   // 99회차: env 수치는 공용 해석기로(Infinity · 음수 · 숫자 아님 → 기본값)
import { edgeId, isPlainObj } from '../central/edgeRecord.js';
import { invTimeMs } from '../util/invTime.js';
import { numOrNull } from '../util/numOrNull.js';
import { expandCompact, compactSensor } from '../idrac/sensorDetail.js'; // v2.659 센서 상세
import { dedupNics } from '../idrac/nicPorts.js'; // v2.728 NIC 포트 중복 제거
import { BIOS_KEYS } from '../idrac/biosKeys.js'; // v2.973 BIOS 설정 — 엣지 compactInv 와 같은 목록
import { sanitizeDev } from '../idrac/deviceTag.js'; // 77회차 — 엣지가 올린 '어느 장비인가'

const byCollector = new Map(); // collectorId -> { at, datacenter, servers: [...] }

/*
 * ⚠⚠ v2.602(감사 CEN2602-01 high): 엣지 export(pull) 원소를 **아는 필드·타입으로 좁혀서** 보관한다.
 * 예전에는 `data.servers` 를 그대로 보관해 `serviceTag: { toString: 1 }` 원소 하나가 dedupRemoteServers 의
 * `String(v)` 에서 TypeError 를 냈고, 그 함수가 함대 전체 물리 서버 집계·3단 지도·전산실 온도의 공용 경로라
 * **중앙 로컬 iDRAC 까지 통째로** 사라졌다(v2.598 CENTRAL 규약 '엣지가 올리는 것은 아는 필드만' 의 pull 쪽 누락).
 * 규칙: 글자 필드는 글자(또는 유한 숫자)만 — 객체·배열·함수는 **null**(지어낸 글자를 넣지 않는다), 숫자 필드는
 * numOrNull(못 읽은 값을 0 으로 만들지 않는다), 인벤토리는 엣지 `compactInv` 와 같은 모양만 받는다.
 */
export const REMOTE_SERVERS_MAX = Math.max(100, envPositive(process.env.COLLECTOR_REMOTE_SERVERS_MAX, 20_000));
const STR_MAX = 256;
const ARR_MAX = 256;

/**
 * 글자(또는 유한 숫자) → 글자(상한), 그 밖 → null.
 * 잘라 낸 글은 **새 글로 만든다** — V8 의 잘린 문자열(sliced string)은 원문을 붙든다. 엣지가 보낸 큰 글(수십 KB)을 잘라 보관하면, 보관소(랙 가림 재료 기록 ·
 * 태그 판정 기억 등)가 그 조각을 쥐고 있는 동안 원문 전체가 메모리에 남았다(2026-11-27 랙 6회차 성능 4 재현: 서버 1,000대 × 50KB × 5주기 → 239.7MB).
 * 입구에서 끊으면 모든 보관소에 한 번에 듣는다(보관소마다 막지 않는다).
 */
export function remoteStr(v, max = STR_MAX) {
  if (typeof v === 'string') return v.length > max ? JSON.parse(JSON.stringify(v.slice(0, max))) : v;   // 새 글(코드 단위 그대로 — 짝 잃은 서로게이트도 바꾸지 않는다)
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
}
const scalar = (v) => (typeof v === 'boolean' ? v : (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : remoteStr(v)));

// 엣지 collector/agent.js compactInv 의 모양 — 키마다 'o'(객체)/'a'(배열) + 잎 필드. 잎은 scalar.
// ⚠ v2.728: 부품 이름·상태·PSU 입력값·디스크 예측 실패·롤업을 받는다 — 엣지 compactInv 와 **짝**이다(한쪽만 넓히면 버려진다,
//   v2.611 CEN2611-01). 상태가 없던 구버전 엣지 보고는 키 자체가 없고, 화면은 그것을 idrac/invView.js statusFieldsMissing 으로 가른다.
const ST = ['health', 'state'];
const INV_SHAPE = {
  // v2.973(A1~A14): 엣지 compactInv 가 새로 싣는 값 — **짝**(한쪽만 넓히면 버려진다). bios.attributes 는 아래 sanitizeRemoteInv 가 따로(목록 키만).
  system: ['o', ['model', 'serviceTag', 'biosVersion', 'hostName', 'health', 'manufacturer', 'powerState', 'assetTag', 'uuid', 'osName', 'osVersion', 'indicatorLED']],   // v3.3.0: osName · osVersion · v3.50 indicatorLED(엣지 compactInv 와 짝)
  cpu: ['o', ['model', 'count', 'cores', 'health', 'threads']],
  memory: ['o', ['totalGiB', 'health']],
  gpus: ['a', ['model', 'name', 'memoryMiB', ...ST, 'manufacturer']],
  idrac: ['o', ['firmwareVersion', 'model']],
  bios: ['o', ['version']],
  powerCap: ['o', ['limitWatts']],
  licenses: ['a', ['name', 'type', 'expiry']],
  network: ['a', ['name', 'mac', 'hostName', 'fqdn', 'ipv4']],
  firmware: ['a', ['type', 'version', 'name']],
  nics: ['a', ['name', 'model', 'firmware'], { ports: ['id', 'link', 'speedMbps', 'mac'] }], // v2.682(R3E-01): mac — 엣지 compactInv 와 짝
  cpus: ['a', ['socket', 'model', 'cores', ...ST, 'threads', 'maxSpeedMHz', 'manufacturer']],
  disks: ['a', ['name', 'model', 'capacityGB', 'media', 'protocol', ...ST, 'predictiveFailure', 'rpm', 'lifeLeftPct']],   // v3.51 lifeLeftPct(엣지 compactInv 와 짝)
  psus: ['a', ['name', 'model', 'manufacturer', 'capacityWatts', 'inputWatts', 'outputWatts', 'lineInputVoltage', ...ST, 'firmware']],
  memoryDimms: ['a', ['locator', 'sizeGB', 'type', 'speedMHz', 'manufacturer', 'partNumber', ...ST, 'rank']],
  storageControllers: ['a', ['name', 'model', 'firmware', 'health', 'speedGbps'], null, ['protocols']],
  pcie: ['a', ['name', 'model', 'manufacturer', 'deviceType', 'health', 'firmware']],
  fans: ['a', ['name', 'model', 'partNumber', ...ST]],
  health: ['o', ['overall', 'processor', 'memory', 'storage', 'psu', 'fan', 'battery', 'gpu']],
};
/** 컬렉션 메타 키 — idrac/redfish.js fetchInventory 의 inv.collections 와 같은 이름(값은 'ok'|'failed' 만 받는다). */
const COLL_KEYS = ['system', 'psus', 'disks', 'storageControllers', 'memoryDimms', 'cpus', 'gpus', 'pcie', 'fans'];
function pickLeaves(src, keys, subArrays, scalarArrays) {
  const o = {};
  for (const k of keys) if (Object.hasOwn(src, k)) o[k] = scalar(src[k]);
  for (const [k, sub] of Object.entries(subArrays || {})) {
    if (!Object.hasOwn(src, k)) continue;
    o[k] = Array.isArray(src[k]) ? src[k].slice(0, ARR_MAX).filter(isPlainObj).map((x) => pickLeaves(x, sub)) : [];
  }
  for (const k of scalarArrays || []) {
    if (!Object.hasOwn(src, k)) continue;
    o[k] = Array.isArray(src[k]) ? src[k].slice(0, 32).map(scalar).filter((x) => x != null) : (remoteStr(src[k]) ?? null);
  }
  return o;
}
// 인벤토리 수집 시각 → epoch ms 는 `util/invTime.js invTimeMs` 하나(v2.732 B4-04 · 2026-12-01 랙 9 · 10회차 — 엄격한 꼴만 · GPU 집계와 같은 함수).

/**
 * 엣지 콤팩트 인벤토리를 모양대로 좁힌다(모르는 키는 버린다). 객체가 아니면 null.
 * v2.732(B4-04): `collectedAt` 이 받은 시각(now)보다 미래면 now 로 자르고 원본을 `edgeCollectedAt` 에 남긴다 — 센서 `t`·
 *   센서 상세 시각(v2.682 R3S-01/02)과 같은 규칙. 미래 시각은 `now - collectedAt` 이 음수라 엣지가 멈춘 뒤에도 인벤토리가
 *   **영원히 신선**(serverParts·gpuCount 의 '낡음' 판정이 오지 않는다)했다. 재정리(pull → 저장)에서도 원본을 잃지 않는다.
 *   now 가 없으면 자르지 않는다(순수 판정 호환).
 */
export function sanitizeRemoteInv(inv, { now = null } = {}) {
  if (!isPlainObj(inv)) return null;
  const out = {};
  for (const [k, [kind, keys, sub, scal]] of Object.entries(INV_SHAPE)) {
    if (!Object.hasOwn(inv, k) || inv[k] == null) continue;
    if (kind === 'o') out[k] = isPlainObj(inv[k]) ? pickLeaves(inv[k], keys, sub, scal) : null;
    else out[k] = Array.isArray(inv[k]) ? inv[k].slice(0, ARR_MAX).filter(isPlainObj).map((x) => pickLeaves(x, keys, sub, scal)) : [];
  }
  // v2.973(반증 R4): 엣지가 싣는 개수만 받는다(라이선스 12 · 관리 NIC 4 — 엣지 compactInv 와 같은 상한).
  if (Array.isArray(out.licenses)) out.licenses = out.licenses.slice(0, 12);
  if (Array.isArray(out.network)) out.network = out.network.slice(0, 4);
  // v2.973 A11: BIOS 설정 — idrac/biosKeys.js 목록 키 + 글자(64자) · 수 · 불리언만(그 밖은 버린다). 엣지 compactInv biosAttrs 와 같은 규칙.
  if (out.bios && isPlainObj(inv.bios) && isPlainObj(inv.bios.attributes)) {
    const a = {};
    for (const k of BIOS_KEYS) {
      if (!Object.hasOwn(inv.bios.attributes, k)) continue;
      const v = inv.bios.attributes[k];
      if (typeof v === 'string') a[k] = v.slice(0, 64); else if (typeof v === 'number' && Number.isFinite(v)) a[k] = v; else if (typeof v === 'boolean') a[k] = v;
    }
    if (Object.keys(a).length) out.bios.attributes = a;
  }
  // v2.728: 컬렉션 메타 — 아는 키 + 'ok'|'failed' 만(그 밖은 버린다). reachable 은 불리언만.
  if (isPlainObj(inv.collections)) {
    const c = {};
    for (const k of COLL_KEYS) if (Object.hasOwn(inv.collections, k) && (inv.collections[k] === 'ok' || inv.collections[k] === 'failed')) c[k] = inv.collections[k];
    out.collections = c;
  }
  if (typeof inv.reachable === 'boolean') out.reachable = inv.reachable;
  // v2.728: 같은 물리 포트가 두 컬렉션으로 두 번 실린 구버전 엣지 보고도 중앙에서 한 번으로 묶는다(idrac/nicPorts.js).
  if (Array.isArray(out.nics)) out.nics = dedupNics(out.nics);
  if (Object.hasOwn(inv, 'collectedAt')) {
    const c0 = scalar(inv.collectedAt);
    const ms = invTimeMs(c0);
    if (ms != null && now != null && Number.isFinite(now) && ms > now) {
      out.collectedAt = now; out.edgeCollectedAt = ms;
    } else {
      // 시각으로 읽히는 값만 받고 **수(epoch ms)로** 둔다(2026-11-28 랙 8회차 S8-5: 엣지가 보낸 글자 'leak 10.77.66.55 …' 가 보관소까지 들어왔다 — '문자열 수치는 수로' 규약).
      //   9회차 F7 · F8 · S9-2: 원문 글자를 남겨 Date.parse 가 느슨히 읽은 글이 그대로 보관됐고(서버 상세 응답에 원문), ISO 글자는 랙 연결 정보 · 부품 판정이 Number() 로
      //   읽어 '못 읽음' 이 됐다 — 한 값을 두 판정이 다르게 다뤘다. 못 읽는 값은 null(못 읽은 값 — 0 이 아니다).
      out.collectedAt = ms;
      const e = numOrNull(inv.edgeCollectedAt);
      if (e != null && ms != null && e > ms) out.edgeCollectedAt = e; // 이미 잘린 값의 재정리 — 원본 유지
    }
  }
  return out;
}
/** 최신 센서 {t, temps:{이름:℃}} — 온도는 숫자만(못 읽은 값은 0 이 아니라 뺀다), 이름은 식별자 규칙. */
/**
 * v2.682(R3S-02): 엣지가 보낸 시각이 받은 시각보다 미래면 받은 시각으로 자른다 — 미래 시각은 `now - t` 가 음수라 그 표본이
 * **영원히 신선** 으로 세어져, 엣지 pull 이 끊긴 뒤에도 중앙 샘플러가 같은 값을 매 주기 '지금 값' 으로 적재한다(v2.504 평탄선).
 * 원본은 호출부가 따로 싣는다(진단). now 가 없으면 자르지 않는다(순수 판정 호환).
 */
export function clampFuture(t, now) {
  if (t == null || now == null || !Number.isFinite(now)) return t;
  return t > now ? now : t;
}
export function sanitizeRemoteSensors(x, { now = null } = {}) {
  if (!isPlainObj(x)) return null;
  const cpu0 = numOrNull(x.cpu);
  const cpuOk = cpu0 != null && cpu0 >= 0 && cpu0 <= 100;
  // v2.680(감사 F-05): 온도 0개 + CPU 만 읽은 위임 서버도 CPU 를 받는다(예전엔 통째로 버려 통합 추이 CPU 가 비었다).
  if (!isPlainObj(x.temps) && !(x.temps == null && cpuOk)) return null;
  const temps = {};
  let n = 0;
  for (const [k, v] of Object.entries(isPlainObj(x.temps) ? x.temps : {})) {
    if (n >= 64) break;
    const name = edgeId(k);
    const c = typeof v === 'number' || typeof v === 'string' ? numOrNull(v) : null;
    if (!name || c == null) continue;
    temps[name] = c; n += 1;
  }
  if (!n && !cpuOk) return null;
  // v2.634: 엣지 폴러 주기(신선도 경계용). 모르는 값·범위 밖은 싣지 않는다(판정은 기본 경계로 떨어진다).
  const cyc = numOrNull(x.cycleMs); const itv = numOrNull(x.intervalMs);
  const t0 = numOrNull(x.t);
  const t = clampFuture(t0, now);
  return {
    t, temps,
    // 미래 시각을 잘랐으면 원본을 남긴다(엣지 시계 앞섬 진단). 이미 잘린 값을 다시 정리할 때(pull → 저장)도 원본을 잃지 않는다.
    ...(t0 != null && t !== t0 ? { edgeT: t0 } : (() => { const e = numOrNull(x.edgeT); return e != null && t != null && e > t ? { edgeT: e } : {}; })()),
    // v2.660: CPU 사용률(0~100 만 — 범위 밖은 퍼센트가 아니다). 구버전 엣지는 싣지 않는다.
    ...(() => { const c = numOrNull(x.cpu); return c != null && c >= 0 && c <= 100 ? { cpu: c } : {}; })(),
    ...(cyc != null && cyc >= 0 && cyc <= 7 * 86_400_000 ? { cycleMs: cyc } : {}),
    ...(itv != null && itv > 0 && itv <= 7 * 86_400_000 ? { intervalMs: itv } : {}),
  };
}
/**
 * v2.659: 엣지가 보낸 센서 상세(콤팩트)를 좁힌다 — 원소는 expandCompact 로 되돌려 **상태를 중앙이 다시 판정**한다
 *   (엣지가 보낸 state 는 받지 않는다). 상한 150 · 넘친 원소·못 읽은 원소는 개수로 밝힌다. 객체가 아니면 null.
 */
export const REMOTE_SENSOR_DETAIL_MAX = 150;
export function sanitizeRemoteSensorDetail(x, { now = null } = {}) {
  if (!isPlainObj(x) || !Array.isArray(x.list)) return null;
  const list = [];
  let dropped = 0;
  for (const o of x.list) {
    if (list.length >= REMOTE_SENSOR_DETAIL_MAX) { dropped += 1; continue; }
    const e = expandCompact(o);
    if (e) list.push(compactSensor(e)); else dropped += 1;
  }
  if (!list.length) return null;
  const om = numOrNull(x.omitted);
  const raw = { at: numOrNull(x.at), thermalAt: numOrNull(x.thermalAt), collAt: numOrNull(x.collAt) };
  const cl = { at: clampFuture(raw.at, now), thermalAt: clampFuture(raw.thermalAt, now), collAt: clampFuture(raw.collAt, now) };
  const futureClamped = cl.at !== raw.at || cl.thermalAt !== raw.thermalAt || cl.collAt !== raw.collAt;
  return {
    ...cl,
    // v2.682(R3S-02): 잘랐으면 엣지 원본 시각(재정리 때도 유지)
    ...(futureClamped ? { edgeTimes: raw }
      : isPlainObj(x.edgeTimes) ? { edgeTimes: { at: numOrNull(x.edgeTimes.at), thermalAt: numOrNull(x.edgeTimes.thermalAt), collAt: numOrNull(x.edgeTimes.collAt) } } : {}),
    collOk: x.collOk === true ? true : (x.collOk === false ? false : null),
    collError: remoteStr(x.collError, 300) || '',
    omitted: (om != null && om >= 0 ? om : 0) + dropped,
    list,
  };
}
// scanRangeId(5차 검토 R6 — 서비스 인벤토리의 스캔 엔트리 조인): 글자만 · 128자. 필드가 없으면 싣지 않는다(구버전 수집 서버 구분).
const SERVER_STR_KEYS = ['name', 'host', 'serviceTag', 'model', 'vcenterId', 'datacenterId', 'type', 'hostName', 'scanRangeId'];
const SERVER_STR_MAX = { scanRangeId: 128 };
/**
 * v2.621(감사 WEB-04): BMC 벤더 — 엣지(2.621+)가 등록부 판정으로 'hpe' | 'dell' 을 싣는다. 이 둘만 값으로 받고
 *   그 밖(모르는 글자·객체)은 **버린다**(필드 없음 = 벤더 미상). 'dell' 도 받는 이유: 구버전 엣지(필드 없음)와
 *   '신버전 엣지가 Dell 이라고 말했다' 를 화면이 구분해야 한다 — 'hpe' 만 받으면 위임 Dell 서버가 영원히 미상이다.
 *   반대로 필드가 없는 행을 Dell 로 채우지 않는다(구버전 엣지의 HPE 를 iDRAC 이라 말하게 된다).
 */
export function remoteVendor(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase();
  return t === 'hpe' || t === 'dell' ? t : null;
}
/**
 * 엣지가 보낸 서버 목록을 정리한다(순수). 평범한 객체 + 유효 id 만 받고, 개수 상한을 넘거나 id 가 나쁜 원소는
 * **버리고 사유별 개수를 돌려준다**(호출부가 상태에 밝힌다 — 조용한 상한 금지).
 * @returns {{ servers: object[], dropped: { notObject:number, badId:number, overCount:number }, coerced:number }}
 */
export const REMOTE_HOSTNAMES_MAX = 16;
/**
 * v2.732(점검 2회차 B6-05): 이 모듈이 기본 상한·지금 시각으로 정제한 목록(배열 객체 자체)을 기억한다 — pull 경로는
 * sanitizeEdgeExport 가 이미 정제한 목록을 setCollectorServers 가 **한 번 더** 정제했다(결과 동일 · 1,100대 약 45ms 낭비).
 * 표지는 모듈 안 WeakMap(33회차 전에는 WeakSet)이라 바깥(엣지 JSON·다른 호출부)이 위조할 수 없다 — 옵션 플래그(`sanitized:true`)로 두면 정제 안 한
 * 목록에 그 플래그를 붙이는 실수가 방어선을 끈다. 상한을 넓히거나 미래 now 로 정제한 목록은 표지하지 않는다(다시 정제).
 */
const _sanitizedLists = new WeakMap();   // 정제한 목록 → 그때 버린 원소 수(33회차 R33L-1 — 받는 쪽이 '일부만 받음' 을 알게)
const droppedTotal = (d) => (d ? (d.notObject || 0) + (d.badId || 0) + (d.overCount || 0) : 0);
export function sanitizeRemoteServers(list, { max = REMOTE_SERVERS_MAX, now = Date.now() } = {}) {
  const dropped = { notObject: 0, badId: 0, overCount: 0 };
  let coerced = 0;
  const servers = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (!isPlainObj(s)) { dropped.notObject += 1; continue; }
    const id = edgeId(s.id);
    if (!id) { dropped.badId += 1; continue; }
    if (servers.length >= max) { dropped.overCount += 1; continue; }
    const o = { id };
    for (const k of SERVER_STR_KEYS) {
      if (!Object.hasOwn(s, k) || s[k] == null) continue;
      o[k] = remoteStr(s[k], SERVER_STR_MAX[k]);
      if (o[k] == null) coerced += 1;
    }
    if (Object.hasOwn(s, 'vendor') && s.vendor != null) {
      const v = remoteVendor(s.vendor);
      if (v) o.vendor = v; else coerced += 1; // 모르는 값은 버리고 센다(조용히 빼지 않는다)
    }
    // v2.682(R3E-01): OS 호스트네임 별칭(통합 성능 모니터링의 호스트네임·IP 근거) — 글자만 · 16개 · 255자. 글자가 아닌 원소는 버리고 센다.
    if (Object.hasOwn(s, 'hostNames') && s.hostNames != null) {
      if (Array.isArray(s.hostNames)) {
        const names = [];
        for (const h of s.hostNames.slice(0, REMOTE_HOSTNAMES_MAX)) {
          const v = typeof h === 'string' ? h.trim().slice(0, 255) : null;
          if (v) names.push(v); else coerced += 1;
        }
        o.hostNames = names;
      } else coerced += 1;
    }
    { const dev = sanitizeDev(s.dev); if (dev) o.dev = dev; }   // 어느 장비인가(77회차 — deviceTag.js). 없으면 옛 엣지다
    o.inv = sanitizeRemoteInv(s.inv, { now });
    o.sensors = sanitizeRemoteSensors(s.sensors, { now });
    o.sensorDetail = sanitizeRemoteSensorDetail(s.sensorDetail, { now });
    // v2.742(감사 EDGE-01): 엣지가 '중앙이 이미 가진 상세' 라 뺐다는 표지 — 상세가 실제로 없을 때만 받는다(setCollectorServers 가 직전 값으로 채운다).
    if (s.sensorDetailSame === true && o.sensorDetail == null) o.sensorDetailSame = true;
    servers.push(o);
  }
  if (max <= REMOTE_SERVERS_MAX && Number.isFinite(now) && now <= Date.now()) _sanitizedLists.set(servers, droppedTotal(dropped));
  return { servers, dropped, coerced };
}

/** 엣지 거부 통계(collector/denyLog.js getCollectorDenyStats 모양)만 받는다. */
export function sanitizeAuthDeny(d) {
  if (!isPlainObj(d)) return null;
  const rec = (x, keys) => pickLeaves(x, keys);
  return {
    count: numOrNull(d.count), lastAt: numOrNull(d.lastAt),
    lastWhy: remoteStr(d.lastWhy, 200) ?? '', lastEndpoint: remoteStr(d.lastEndpoint, 200) ?? '',
    recent: Array.isArray(d.recent) ? d.recent.slice(0, 20).filter(isPlainObj).map((x) => rec(x, ['at', 'endpoint', 'ip', 'why', 'tokenLen', 'fp', 'ua'])) : [],
    bySrc: Array.isArray(d.bySrc) ? d.bySrc.slice(0, 12).filter(isPlainObj).map((x) => rec(x, ['ip', 'count', 'firstAt', 'lastAt', 'lastWhy', 'lastEndpoint'])) : [],
  };
}

/**
 * export 응답 전체를 pull 이 쓰는 필드만으로 좁힌다(순수). version·agent·hostname 은 64자 글자,
 * power.byHost 원소는 평범한 객체만, servers 는 sanitizeRemoteServers.
 */
/**
 * v2.771(점검 R6-F4-1): export `power.byHost` 원소 개수 상한. 엣지 collector/agent.js buildExport 는 서버 1대당 한 행(serverId 중복 제거)을
 *   내보내므로 servers 와 같은 상한(REMOTE_SERVERS_MAX)이 기본이다. 예전에는 상한이 응답 바이트(64MB)뿐이라 약 29바이트 원소 200만 개가
 *   지나갔고 puller 의 원소별 setRemoteHost·db.latest + insertMany 한 트랜잭션이 이벤트 루프를 동기로 멈췄다(10만 건 약 1초 · 100만 건 8초 재현).
 */
export const REMOTE_BYHOST_MAX = Math.max(100, envPositive(process.env.COLLECTOR_REMOTE_BYHOST_MAX, REMOTE_SERVERS_MAX));

export function sanitizeEdgeExport(data) {
  const d = isPlainObj(data) ? data : {};
  const byHost = [];
  const power = isPlainObj(d.power) ? d.power : {};
  // v2.771(R6-F4-1): 버린 원소는 serversDropped 와 같은 규약으로 센다(조용히 빼지 않는다). byHost 배열이 없으면 null.
  const byHostDropped = Array.isArray(power.byHost) ? { notObject: 0, overCount: 0 } : null;
  for (const h of Array.isArray(power.byHost) ? power.byHost : []) {
    if (!isPlainObj(h)) { byHostDropped.notObject += 1; continue; }
    // 상한에 닿으면 나머지는 글자 하나 만들지 않고 센다(길이만 — 남은 원소를 훑지 않는다).
    if (byHost.length >= REMOTE_BYHOST_MAX) { byHostDropped.overCount = power.byHost.length - byHost.length - byHostDropped.notObject; break; }
    const sid = (typeof h.serverId === 'number' && Number.isFinite(h.serverId)) ? h.serverId : (edgeId(h.serverId) || null);
    byHost.push({
      host: remoteStr(h.host) ?? '', watts: typeof h.watts === 'number' || typeof h.watts === 'string' ? numOrNull(h.watts) : null,
      ts: (typeof h.ts === 'number' && Number.isFinite(h.ts)) ? h.ts : null,
      serverName: remoteStr(h.serverName), serverId: sid,
      serviceTag: remoteStr(h.serviceTag) ?? '', model: remoteStr(h.model) ?? '',
    });
  }
  const sv = Array.isArray(d.servers) ? sanitizeRemoteServers(d.servers) : null;
  return {
    // v2.742(EDGE-01): 센서 상세 변경분 커서(엣지 collector/agent.js 형식만 — 그 밖은 null = 다음 pull 은 전량).
    sdCursor: typeof d.sdCursor === 'string' && SD_CURSOR_RE.test(d.sdCursor) ? d.sdCursor : null,
    version: remoteStr(d.version, 64) ?? '', agent: remoteStr(d.agent, 64) ?? '', hostname: remoteStr(d.hostname, 64) ?? '',
    datacenter: remoteStr(d.datacenter, 128) ?? '', mock: d.mock === true,
    authDeny: sanitizeAuthDeny(d.authDeny),
    power: { byHost }, byHostDropped,
    servers: sv ? sv.servers : null, // null = 구버전 엣지(필드 없음) — 빈 배열로 교체한다
    serversDropped: sv ? sv.dropped : null, serversCoerced: sv ? sv.coerced : 0,
  };
}

/** v2.742(EDGE-01): 엣지 커서 형식 — collector/agent.js 와 같다(<프로세스 표지 12자>:<세대>). */
export const SD_CURSOR_RE = /^[0-9a-f]{12}:\d{1,15}$/;

/**
 * v2.742(EDGE-01): 직전에 받은 상세를 다시 쓸 때 시각을 **지금 기준으로 다시 자른다** — 전량을 다시 받았을 때 sanitizeRemoteSensorDetail
 *   이 하는 일과 같다(엣지 시계가 앞서 잘렸던 값은 원본 edgeTimes 에서 다시 자르고, 원본이 지금보다 앞서지 않으면 원본을 쓴다).
 *   그래야 생략한 서버의 나이 판정이 전량을 받았을 때와 같다.
 */
function reclampKeptDetail(d, now) {
  if (!d || !isPlainObj(d.edgeTimes)) return d;
  const raw = { at: numOrNull(d.edgeTimes.at), thermalAt: numOrNull(d.edgeTimes.thermalAt), collAt: numOrNull(d.edgeTimes.collAt) };
  const cl = { at: clampFuture(raw.at, now), thermalAt: clampFuture(raw.thermalAt, now), collAt: clampFuture(raw.collAt, now) };
  const stillFuture = cl.at !== raw.at || cl.thermalAt !== raw.thermalAt || cl.collAt !== raw.collAt;
  const { edgeTimes: _e, ...rest } = d;
  return { ...rest, ...cl, ...(stillFuture ? { edgeTimes: raw } : {}) };
}

/** v2.742(EDGE-01): 다음 pull 에 보낼 센서 상세 커서(없으면 null — 전량을 받는다). */
export function sensorDetailCursorOf(collectorId) {
  return byCollector.get(String(collectorId || '').trim())?.sdCursor || null;
}

/** Replace the whole server set reported by one collector. Call only on a
 *  successful pull (skip on failure to preserve the last good snapshot).
 *  v2.742(EDGE-01): `sensorDetailSame` 표지가 붙은 서버는 **직전에 받은 그 서버의 상세**로 채운다. 직전 값이 없는 서버가 하나라도 있거나
 *  직전 저장분의 커서가 이번 요청의 커서와 다르면(겹친 pull 등) 커서를 비워 다음 pull 이 전량을 받게 한다(스스로 복구).
 *  @returns {{ kept: number, missing: number }} 직전 값으로 채운 수 · 직전 값이 없어 비운 수 */
export function setCollectorServers(collectorId, datacenter, servers, { sdCursor = null, sdSince = null, now = Date.now(), foreign = false } = {}) {
  const id = String(collectorId || '').trim();
  if (!id) return { kept: 0, missing: 0 };
  // 정리는 이 함수 안에서 한다(v2.602 CEN2602-01) — 다른 호출부가 생겨도 원본을 그대로 보관하지 않게.
  // v2.732(B6-05): 이 모듈이 이미 정제한 목록(WeakSet 표지 — pull 의 sanitizeEdgeExport 결과)은 다시 정제하지 않는다.
  // 33회차 R33L-1(재현 · 그 전부터): 상한 · 형식으로 버린 원소 수를 목록과 함께 둔다 — 랙 실장도(`rack/material.js fleetSourceGaps`)가 일부만 받은 목록으로
  //   '그 서버 없음(찾지 못함 · 미배치 수 · 지울 후보)' 을 단정하지 않게(버린 서버의 관리 주소가 기록 관리에서 지울 후보로 보였다 — 지우면 그 주소가 든 이름이 조회 계정에 원문).
  let dropped = 0; let list;
  if (Array.isArray(servers) && _sanitizedLists.has(servers)) { list = servers; dropped = _sanitizedLists.get(servers); }
  else { const r = sanitizeRemoteServers(servers); list = r.servers; dropped = droppedTotal(r.dropped); }
  const prev = byCollector.get(id) || null;
  let kept = 0; let missing = 0; let prevById = null;
  for (const s of list) {
    if (!s.sensorDetailSame) continue;
    delete s.sensorDetailSame;   // 표지는 보관하지 않는다(소비처가 모르는 필드)
    if (!prevById) prevById = new Map((prev?.servers || []).map((x) => [String(x.id), x]));
    const p = prevById.get(String(s.id));
    if (p) { s.sensorDetail = reclampKeptDetail(p.sensorDetail ?? null, now); kept += 1; }
    else { s.sensorDetail = null; missing += 1; }
  }
  const cursor = typeof sdCursor === 'string' && SD_CURSOR_RE.test(sdCursor) && !missing && (!kept || prev?.sdCursor === sdSince) ? sdCursor : null;
  byCollector.set(id, { at: Date.now(), datacenter: String(datacenter || ''), servers: list, sdCursor: cursor, dropped, foreign });
  return { kept, missing };
}

/**
 * 이 프로세스가 기동 뒤 서버 목록을 한 번이라도 받은 수집 서버인가(목록은 메모리뿐 — 재시작 직후 · 첫 pull 이 성공하기 전에는 없다).
 * 랙 실장도가 '아직 받지 못한 목록' 을 '그 서버 없음' 으로 단정하지 않으려고 본다(20회차 반증 R20S-3 · R20S-4 — `rack/material.js fleetSourceGaps`).
 */
export function hasCollectorServers(collectorId) {
  return byCollector.has(String(collectorId || '').trim());
}

/**
 * 그 수집 서버가 올린 지금 목록과 받은 때(읽기 전용 공유본 — 당길 때마다 통째로 새 배열이다 · 받은 적이 없으면 null). 대상마다 묻는 자리에서 전체를 복사하지 않게(랙 75회차).
 * 등록된 주소에서 **다른 엣지**가 답한 목록(정체 불일치)도 null — 그 목록의 서버는 이 엣지가 맡은 서버가 아니다(77회차).
 */
export function collectorServersShared(collectorId) { const x = byCollector.get(String(collectorId || '').trim()); return x && !x.foreign ? { at: x.at, list: x.servers } : null; }

/**
 * 그 수집 서버의 지금 목록을 만들 때 버린 원소 수(상한 초과 · 객체 아님 · id 오류 — 33회차 R33L-1). 목록을 받지 못했으면 0(받지 못함은 `hasCollectorServers` 가 따로 본다).
 * 버린 것이 있으면 그 목록은 **일부**다 — 랙 실장도가 그 목록으로 '없음' 을 단정하지 않는다.
 */
export function collectorServersDropped(collectorId) {
  return byCollector.get(String(collectorId || '').trim())?.dropped || 0;
}

/** Drop a collector's remote servers (e.g. collector removed/disabled). */
export function clearCollectorServers(collectorId) {
  byCollector.delete(String(collectorId || '').trim());
}

/** All remote servers across collectors, tagged remote:true + collectorId.
 *  Each carries the compact inventory as `.inv` (null if the edge had none). */
export function allRemoteServers() {
  const out = [];
  for (const [collectorId, e] of byCollector) {
    for (const s of e.servers || []) {
      out.push({ ...s, dev: undefined, remote: true, collectorId, collectorDatacenter: e.datacenter });   // dev(어느 장비인가)는 비밀번호를 보낼 쪽만 본다 — `collectorServersShared`
    }
  }
  return out;
}

/**
 * 물리 식별키(서비스태그>id>주소)로 원격 서버 목록을 dedup한다. 같은 엣지를 둘 이상의
 * 수집서버(예: 대소문자만 다른 'nj'·'NJ')가 pull하면 동일 서버가 중복 유입돼 목록·집계가
 * 2배로 부풀던 것을 방지한다. 중복 시 datacenterId가 채워진 쪽을 우선 보존(귀속 손실 방지).
 * 서로 다른 엣지는 태그/id가 달라 합쳐지지 않는다.
 */
/**
 * `dedupRemoteServers` 의 물리 식별키(서비스태그 > id > 주소 · 소문자) — 판정은 이것 하나. 빈 글자면 합치지 않는다.
 * 랙 실장도 재료 공백(`rack/material.js fleetSourceGaps` — 받지 못한 엣지가 들어오면 합치기가 바꿔 넣을 수 있는 서버, 22회차 R22S-1)이 같은 키를 쓴다.
 */
export function remoteDedupKey(s) {
  const norm = (v) => String(v || '').trim().toLowerCase();
  return norm(s?.serviceTag) || norm(s?.id) || norm(String(s?.host || '').replace(/^https?:\/\//, ''));
}
export function dedupRemoteServers(list = []) {
  const byKey = new Map();
  const out = [];
  for (const s of list) {
    const key = remoteDedupKey(s);
    if (!key) { out.push(s); continue; } // 키 없으면 합치지 않고 그대로
    const idx = byKey.get(key);
    if (idx === undefined) { byKey.set(key, out.length); out.push(s); continue; }
    if (!out[idx].datacenterId && s.datacenterId) out[idx] = s; // 중복: datacenterId 있는 쪽 우선
  }
  return out;
}

/** Find one remote server by id (for the detail-inventory popup). */
export function findRemoteServer(id) {
  const want = String(id || '');
  for (const [collectorId, e] of byCollector) {
    for (const s of e.servers || []) {
      if (String(s.id) === want) return { ...s, dev: undefined, remote: true, collectorId, collectorDatacenter: e.datacenter, pulledAt: e.at ?? null };
    }
  }
  return null;
}

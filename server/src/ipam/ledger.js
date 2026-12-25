/**
 * IPAM ledger builder — turns a snapshot into a per-center IP record list.
 * Shared by the /tools/ipam API and the SQLite exporter so both stay in sync.
 */

import { getIgnoreMatcher, getClassifier, settingsRev } from './settings.js';
import { getAnnotations, annotationsRev } from './annotations.js';
import { scanResultList, scanResultListAsync, ipHistoryEntry, scanRev, macIpCount, LOCAL as SCAN_LOCAL } from './scanStore.js';
import { getOverrides, overridesRev } from './overrides.js';
import { findPolicy, policiesRev, getPolicies } from './rangePolicies.js';
import { ipToNum, numToIp, strictIpv4Num, canonIp } from '../util/ipv4.js';
import { currentScanDatacenters } from './scanDatacenterSource.js'; // v2.638: 스캔 결과의 데이터센터 귀속
import { datacenterOfVcenter } from '../datacenter/store.js';
import { createYielder } from '../util/timeSlice.js';
import { netNameFields } from './hostNames.js'; // v2.991: 호스트명 칸(관리상태 이름 > 역DNS > mDNS > NetBIOS)
import { netMacFields } from './macVendor.js'; // v2.999: 제조사 · MAC 칸(ARP > NetBIOS)
import { dnsFwdFields } from './dnsConfirm.js'; // v3.2.0: 역DNS 이름의 정방향 확인(DNS 정합성)
import { conflictRev, conflictSuspectOf } from './conflictState.js'; // v3.1.0: 충돌 의심(알림 엔진 평가가 판정)
import { scopeSig } from '../util/scopeSig.js';

// buildIpamRows 결과 메모이즈 — 같은 스냅샷·스코프·설정/주석/스캔/override/정책 리비전이면 재계산하지 않는다.
// (API·서브넷대장·xlsx·CSV·syncLedger가 같은 입력으로 여러 번 호출 → 중복 계산 제거)
const _ipamCache = new Map(); // key -> rows결과
// v2.580(TUNE-B): 캐시 키의 첫 조각은 `snap.generatedAt`(스냅샷 세대)다. 예전에는 '최근 32개' 만 지켰는데,
// `store.js` 가 **매 폴링(30초)마다** `buildIpamRows(snapshot)` 을 부르므로 세대가 바뀔 때마다 새 항목이
// 들어오고 지난 세대 항목은 **다시 히트할 수 없는데도** 32개가 찰 때까지 남았다. 힙 스냅샷 비교(4.7분,
// MOCK_SCALE=3)로 확인 — 새 객체 54.7MB 중 대부분이 `_ipamCache > Map.table > Object.rows` 아래였고,
// 힙 상한 160MB 서버는 9분 만에 OOM 이었다(32세대 × 세대당 수 MB 가 상주). 지금은 **현재 세대와 다른
// 세대의 항목을 전부 버린다** — 같은 세대의 여러 scope(다중 vCenter 동시 조회) 는 그대로 남고, 32개 상한은
// 한 세대 안의 백스톱으로 유지한다.
const MAX_CACHE_ENTRIES = 32;
const generationOf = (key) => { const s = String(key); const i = s.indexOf('|'); return i < 0 ? null : s.slice(0, i); };
function putGenerationCache(map, key, value) {
  const gen = generationOf(key);
  if (gen != null) for (const k of map.keys()) { const g = generationOf(k); if (g != null && g !== gen) map.delete(k); }
  map.set(key, value);
  if (map.size > MAX_CACHE_ENTRIES) map.delete(map.keys().next().value);
}
// v2.733(C6-01): 원장을 실제로 새로 만든 횟수(캐시 적중 제외) — 서브넷 목록 메모가 폴링마다 원장을 다시 만들지 않는지 테스트가 본다.
let _rowBuilds = 0;
let _rowBuildsSync = 0; let _rowBuildsAsync = 0; // v2.740(F-06): 동기·양보 재구성 횟수 — 라우트가 동기로 만들지 않는지 테스트가 본다
/** 테스트·진단용 — 캐시 항목 수와 세대 수. */
export function _ledgerCacheStats() {
  const gens = (m) => new Set([...m.keys()].map(generationOf)).size;
  return {
    rows: _ipamCache.size, rowsGenerations: gens(_ipamCache), sheets: _sheetCache.size, sheetsGenerations: gens(_sheetCache),
    subnets: _subnetMemo.size, builds: _rowBuilds, syncBuilds: _rowBuildsSync, asyncBuilds: _rowBuildsAsync, inflight: _ipamInflight.size,
  };
}
// 캐시 키에 사용자 scope 서명(sc:)을 반드시 포함한다 — 빠지면 무제한 계정의 전체 원장이
// 범위 제한 계정에 캐시 히트로 새어 나간다(M1 캐시 교차 유출과 동형). allowed=null='all'.
/** 스냅샷 세대 밖의 변동 축(설정·주석·스캔·override·정책 리비전) — 라우트 memo 키가 같이 써야 주석 저장 직후 TTL 동안 낡은 응답이 나가지 않는다(v2.582 TUNE-1). */
// v3.1.0: c = 충돌 의심 목록 리비전(alerts.js 평가가 바꾼다 — 대장 '충돌 의심' 배지)
export function ipamRevKey() { return `s${settingsRev()}|a${annotationsRev()}|n${scanRev()}|o${overridesRev()}|p${policiesRev()}|c${conflictRev()}`; }
// v2.638: 스캔 행의 데이터센터 귀속(scanDatacenter.js)도 키에 넣는다 — 스캔 설정의 데이터센터·DataCenter 할당을 바꾸면
//   다음 스냅샷 세대(30초)를 기다리지 않고 대장이 다시 만들어진다. 범위 계정은 스캔 행을 받지 않으므로 넣지 않는다.
//   vCenter 를 고른 조회(vcenterId)는 그 vCenter 의 DataCenter 할당도 넣는다(그 할당이 어떤 스캔 행이 보이는지를 정한다).
const _dcKey = (snap, vcenterId, allowed) => (allowed ? '' : `|d${currentScanDatacenters(snap?.vcenters).sig}${vcenterId ? `@${datacenterOfVcenter(vcenterId)}` : ''}`);
// v2.639(감사 S6): 리비전 조각은 ipamRevKey() 하나 — 예전에는 같은 `s|a|n|o|p` 를 여기서 다시 적었다(축을 더할 때 한쪽만 늘면 라우트 memo 와
//   원장 캐시가 다른 것을 본다). 범위 조각은 util/scopeSig.js(v3.23.2 — 예전 join(',') · 'all' 은 쉼표 · 'all' id 로 충돌).
const _ipamKey = (snap, vcenterId, allowed = null) => `${snap?.generatedAt || ''}|${vcenterId || ''}|sc${scopeSig(allowed)}|${ipamRevKey()}${_dcKey(snap, vcenterId, allowed)}`;

// 자동 발견 출처(discovery)를 사용자 친화 reconcile 상태로 매핑.
// vcenter=vCenter만 인식 · scan=스캔만 발견(수동) · both=양쪽 · manual=운영자 등록(자동발견 없음)
const reconcileOf = (discovery) => (discovery === 'both' ? 'both' : discovery === 'scan' ? 'scan' : discovery === 'vcenter' ? 'vcenter' : 'manual');

const RESERVE_SOON_MS = 14 * 86_400_000; // 예약 만료 임박 기준(14일)

// v2.586 — IPv4 파싱은 util/ipv4.js 하나(6벌이 서로 달랐다). 호출부 호환을 위해 재수출한다.
export { ipToNum };

/** "CentOS 7 (64-bit)" → { osName:'CentOS', osVersion:'7' } 식으로 분리. */
export function parseOs(guestOS) {
  // v2.601(감사 SEC2601-02): 아래 정규식은 게으른 접두·후행 \s* 때문에 긴 숫자/공백 줄에서 O(n²) 다
  //   (숫자 4,000자 약 77ms). guestFullName 은 실제로 수십 자라 256자로 먼저 자르고, 후행 공백은 trimEnd() 로 뗀다(선형).
  const s = String(guestOS || '').slice(0, 256).trimEnd().replace(/\(\d+-bit\)$/i, '').trim();
  if (!s) return { osName: '', osVersion: '' };
  const m = s.match(/^(.*?)[\s-]*((?:\d+\.)+\d+|\d{4}|\d+(?:\s*R\d)?)\s*$/);
  if (m && m[2]) return { osName: (m[1] || '').trim() || s, osVersion: m[2].trim() };
  return { osName: s, osVersion: '' };
}

/*
 * v2.731(점검 A6-02 — 재현): 원장 재구성 비용은 v2.638 이 스캔 행을 넣은 뒤로 **스캔 IP 수에 비례**한다(목 VM 6,004 + 스캔 5만 =
 *   365~437ms, 스캔 20만 = 2~2.9초 — store.refresh 안에서 동기). 계산은 생성기(`ipamRowsGen`) 하나이고 두 판이 그것을 돌린다:
 *   동기판 `buildIpamRows` 는 끝까지 돌리고(라우트·서브넷 대장 — 예전과 같다), 양보판 `buildIpamRowsAsync` 는 양보 지점마다
 *   시간을 보고(util/timeSlice.js) 이벤트 루프에 양보한다(store.syncLedger 가 큰 원장에서 쓴다). **같은 코드**라 입력이 그대로면
 *   결과가 같다(테스트가 깊은 비교로 대조). 행 정렬도 조각 정렬 + 안정 병합이다(Array.prototype.sort 는 안정 정렬이라 결과가 하나다).
 *   이력은 맵 전체를 복사하지 않고 행마다 `ipHistoryEntry(ip)` 로 본다(20만 IP 복사 300~540ms 를 없앴다).
 */
const YIELD_MASK = 255; // 루프 256회마다 양보 지점 — 양보할지는 구동기(createYielder)가 시간으로 정한다
const SORT_CHUNK = 8192;
const byIpNum = (a, b) => (a.ipNum ?? Infinity) - (b.ipNum ?? Infinity);

/** 안정 정렬 — 조각마다 Array.prototype.sort(안정) 후 인접 조각을 안정 병합한다(같은 키·NaN 비교는 왼쪽 먼저). 결과는 한 번 정렬과 같다. */
function* stableSortGen(arr, cmp) {
  if (arr.length <= SORT_CHUNK) return arr.slice().sort(cmp);
  let runs = [];
  for (let i = 0; i < arr.length; i += SORT_CHUNK) { runs.push(arr.slice(i, i + SORT_CHUNK).sort(cmp)); yield; }
  while (runs.length > 1) {
    const next = [];
    for (let i = 0; i < runs.length; i += 2) {
      if (i + 1 >= runs.length) { next.push(runs[i]); continue; }
      const a = runs[i]; const b = runs[i + 1]; const m = new Array(a.length + b.length);
      let x = 0; let y = 0; let k = 0;
      while (x < a.length && y < b.length) {
        m[k++] = cmp(a[x], b[y]) > 0 ? b[y++] : a[x++];
        if ((k & 4095) === 0) yield;
      }
      while (x < a.length) m[k++] = a[x++];
      while (y < b.length) m[k++] = b[y++];
      next.push(m);
      yield;
    }
    runs = next;
  }
  return runs[0];
}

/** Build IP rows + summary from a snapshot, optionally scoped to one vCenter. */
/**
 * v3.8.1: 캐시에 있는 원장만 돌려준다(없으면 null — **만들지 않는다**). 알림 평가처럼 동기로 도는 주기 경로가 새 스냅샷 직후(원장 동기화가 아직
 *   끝나지 않은 때) 원장을 그 자리에서 동기로 다시 만들어 이벤트 루프를 막지 않게 한다(v2.740 F-06 — VM 4만 대 실측 260~400ms).
 */
export function peekIpamRows(snap, vcenterId, allowed = null) {
  return _ipamCache.get(_ipamKey(snap, vcenterId || '', allowed)) || null;
}

export function buildIpamRows(snap, vcenterId, allowed = null) {
  vcenterId = vcenterId || ''; // undefined/null → '' 정규화(스코프·정책 매칭·캐시키 일관)
  const _ck = _ipamKey(snap, vcenterId, allowed);
  const _hit = _ipamCache.get(_ck);
  if (_hit) return _hit;
  _rowBuilds += 1; _rowBuildsSync += 1;
  const it = ipamRowsGen(snap, vcenterId, allowed, scanResultList());
  let step = it.next();
  while (!step.done) step = it.next();
  const out = tagLedger(step.value, _ck);
  putGenerationCache(_ipamCache, _ck, out);
  return out;
}

/*
 * v2.740(감사 F-06 — 재현): `/tools/ipam`·`/sheet`·엑셀·CSV 는 원장을 스냅샷 세대 키로 찾는다. v2.619 입력 지문 생략으로 store 가 원장을
 *   다시 만들지 않은 세대에는 캐시가 비어 있어, 그 세대의 첫 요청이 원장을 **동기로** 다시 만들었다(합성 VM 4만 대 실측:
 *   IPMS 검색 `?q=` 1건이 이벤트 루프를 260~400ms, `/sheet` 250~500ms 멈췄다 — 검색어마다 URL 이 달라 세대마다 되풀이).
 *   서브넷 목록(v2.733 C6-01)처럼 입력 지문 키로 바꾸지 않은 이유: 이 응답들은 원장 행의 `owner`(스냅샷 VM·호스트 객체 — 호스트
 *   CPU·메모리, VM 메모 등 입력 지문 밖의 값)와 시각 판정(예약 만료 임박)을 싣는다. 지문 키로 옛 세대 행을 다시 쓰면 그 값이 낡는다.
 *   그래서 결과(세대 키·행 내용)는 그대로 두고 **계산을 양보판으로** 돌린다: 같은 키의 진행 중 계산은 공유하고(검색어마다 URL 이 달라
 *   memoJson 합류가 안 된다), 계산 도중 관리 입력이 바뀌면 한 번 더 양보판으로, 그래도 바뀌면 동기로 끝낸다(진행 보장 — store 와 같은 규칙).
 *   `shouldCache()` 가 거짓이면(그 사이 새 스냅샷 세대가 게시됨) 결과를 캐시에 넣지 않는다 — 옛 세대 결과가 새 세대 항목을 밀어내지 않게.
 */
const LEDGER_KEY = Symbol('ipamLedgerKey');
/** 원장 결과에 만든 키를 비열거 속성으로 붙인다 — buildSubnetSheets 가 넘겨받은 원장이 지금 입력의 것인지 확인한다(JSON 에 실리지 않는다). */
function tagLedger(out, key) {
  if (out && typeof out === 'object' && out[LEDGER_KEY] !== key) Object.defineProperty(out, LEDGER_KEY, { value: key, enumerable: false, configurable: true });
  return out;
}
const _ipamInflight = new Map(); // key -> Promise(원장)
/**
 * 라우트용 원장 — 결과는 `buildIpamRows(snap, vcenterId, allowed)` 와 같고, 캐시에 없으면 양보하며 만든다(같은 키는 한 번만 계산).
 * @param {object} [opts]
 * @param {() => boolean} [opts.shouldCache] 거짓이면 결과를 캐시에 넣지 않는다(새 세대가 게시됐다)
 * @param {number} [opts.sliceMs]
 */
export async function buildIpamRowsShared(snap, vcenterId, allowed = null, opts = {}) {
  vcenterId = vcenterId || '';
  const ck = _ipamKey(snap, vcenterId, allowed);
  const hit = _ipamCache.get(ck);
  if (hit) return hit;
  let p = _ipamInflight.get(ck);
  if (!p) {
    const o = { shouldCache: opts.shouldCache, ...(Number.isFinite(opts.sliceMs) ? { sliceMs: opts.sliceMs } : {}) };
    p = (async () => (await buildIpamRowsAsync(snap, vcenterId, allowed, o))
      || (await buildIpamRowsAsync(snap, vcenterId, allowed, o))
      || buildIpamRows(snap, vcenterId, allowed))();
    _ipamInflight.set(ck, p);
    p.finally(() => { if (_ipamInflight.get(ck) === p) _ipamInflight.delete(ck); }).catch(() => {});
  }
  return p;
}

/**
 * v2.731(점검 A6-02): `buildIpamRows` 의 양보판 — 결과는 같고, 계산 도중 `sliceMs` 마다 이벤트 루프에 양보한다.
 * @param {object} [opts]
 * @param {number} [opts.sliceMs=10] 이만큼 연속으로 돌았으면 양보
 * @param {() => boolean} [opts.isCancelled] 참이면 중간에 멈춘다(더 새 동기화가 시작됐다)
 * @param {object} [opts.stats] 채워 준다 — { yields, aborted: null|'cancelled'|'changed' }
 * @param {() => boolean} [opts.shouldCache] v2.740: 끝난 뒤 거짓이면 결과를 돌려주되 캐시에 넣지 않는다
 * @returns {Promise<object|null>} null = 취소됐거나 계산 도중 관리 입력(설정·주석·스캔·override·정책 리비전 또는 데이터센터 귀속)이
 *   바뀌었다(섞인 결과를 내지 않는다 — 호출부가 다음 주기에 다시 만든다). 캐시에 넣는 것은 끝까지 온전히 만든 결과뿐이다.
 */
export async function buildIpamRowsAsync(snap, vcenterId, allowed = null, opts = {}) {
  vcenterId = vcenterId || '';
  const stats = opts.stats && typeof opts.stats === 'object' ? opts.stats : {};
  stats.yields = 0; stats.aborted = null;
  const isCancelled = typeof opts.isCancelled === 'function' ? opts.isCancelled : () => false;
  const ck = _ipamKey(snap, vcenterId, allowed);
  const hit = _ipamCache.get(ck);
  if (hit) return hit;
  const maybeYield = createYielder(Number.isFinite(opts.sliceMs) && opts.sliceMs > 0 ? opts.sliceMs : 10);
  const done = (reason) => { stats.yields = maybeYield.count(); stats.aborted = reason; return null; };
  const scanList = await scanResultListAsync(maybeYield, isCancelled);
  if (!scanList) return done('cancelled');
  _rowBuilds += 1; _rowBuildsAsync += 1;
  const it = ipamRowsGen(snap, vcenterId, allowed, scanList);
  let step = it.next();
  while (!step.done) {
    if ((await maybeYield()) && isCancelled()) { it.return(); return done('cancelled'); }
    step = it.next();
  }
  stats.yields = maybeYield.count();
  if (isCancelled()) return done('cancelled');
  if (_ipamKey(snap, vcenterId, allowed) !== ck) return done('changed');
  const again = _ipamCache.get(ck); // 그 사이 동기판이 같은 입력으로 이미 만들었다 — 한 벌만 남긴다
  if (again) return again;
  const out = tagLedger(step.value, ck);
  // v2.740(F-06): 라우트 계산이 끝나기 전에 새 스냅샷 세대가 게시됐으면 캐시에 넣지 않는다(옛 세대가 새 세대 항목을 지우지 않게).
  if (typeof opts.shouldCache === 'function' && !opts.shouldCache()) return out;
  putGenerationCache(_ipamCache, ck, out);
  return out;
}

/**
 * v2.744(감사 VC-01 — 재현): ESXi 호스트의 원장 IP. 예전에는 `host.name` 이 IP 일 때만 원장에 넣고 FQDN 이면 건너뛰었다
 *   (주석이 '이름이 FQDN 이면 관리 IP 가 없다' 고 적었다). 그런데 수집기는 `host.mgmtIp`(config.network.vnic 의 첫 IPv4 —
 *   vcenter/soapClient.js)를 이미 싣고 엣지 수신도 받는다. 그래서 VMware 권장 방식(FQDN 등록)인 현장에서 스캔에 잡힌 ESXi 관리 IP 가
 *   '(네트워크 스캔)' 미지 장비로 보였고, 같은 IP 를 쓰는 다른 vCenter VM 과의 충돌도 잡히지 않았다.
 *   규칙: 이름이 IP 면 예전 그대로 이름(느슨한 ipToNum — 기존 키 호환). 아니면 mgmtIp 가 **정규형 IPv4** 일 때만 그 값
 *   (비정규 표기는 8진 오해석 위험이 있어 쓰지 않는다 — util/ipv4.js strictIpv4Num, 0.0.0.0 은 미설정 표기라 뺀다).
 *   ⚠ 한계: mgmtIp 는 첫 vnic(보통 vmk0)의 IPv4 다 — vmk0 에 IPv4 가 없으면 다음 vmk(vMotion 등)의 IP 일 수 있다.
 *   원장 행·known(스캔 판정)·vcByIp(충돌)·쓰기 범위 소유 맵(ipVcenterOwners)이 모두 이 함수 하나를 쓴다(판정이 어긋나지 않게).
 * @returns {{ip:string, n:number}|null}
 */
export function hostLedgerIp(h) {
  const byName = ipToNum(h?.name);
  if (byName != null) return { ip: h.name, n: byName };
  const m = strictIpv4Num(h?.mgmtIp);
  if (typeof m !== 'number' || m === 0) return null;
  return { ip: numToIp(m), n: m };
}

function* ipamRowsGen(snap, vcenterId, allowed, scanList) {
  let tick = 0;
  let vms = snap.vms || [];
  let hosts = snap.hosts || [];
  // 사용자 scope(보안 경계)를 요청 vcenterId(뷰 필터)보다 먼저 강제. allowed=null 이면 무제한(기존).
  if (allowed) {
    vms = vms.filter((v) => allowed.has(v.vcenterId));
    hosts = hosts.filter((h) => allowed.has(h.vcenterId));
  }
  if (vcenterId) {
    vms = vms.filter((v) => v.vcenterId === vcenterId);
    hosts = hosts.filter((h) => h.vcenterId === vcenterId);
  }
  // known/충돌 판정의 '유니버스' — 무제한은 전체 스냅샷, 범위 제한은 허용 vCenter 로 축소한다
  // (축소하지 않으면 conflictVcenters 로 범위 밖 vCenter id 가 새고, 스캔 판정도 전체 기준이 된다).
  const uniVms = allowed ? (snap.vms || []).filter((v) => allowed.has(v.vcenterId)) : (snap.vms || []);
  const uniHosts = allowed ? (snap.hosts || []).filter((h) => allowed.has(h.vcenterId)) : (snap.hosts || []);
  const vcName = {};
  for (const vc of snap.vcenters || []) vcName[vc.id] = vc.name;

  const ignored = getIgnoreMatcher();
  const classify = getClassifier();
  // v2.611(감사 PERF2611-01): 30초마다 도는 원장 재구성에서 같은 IP 문자열을 행당 3~4번 파싱했다(ignored·ipToNum·classify 가
  //   각자 ipToNum). 행당 한 번 파싱한 숫자를 숫자판(.num)에 넘기고, 무시 규칙이 비어 있으면(.empty) 매처 호출을 건너뛴다.
  //   숫자판이 없는 매처·분류기(테스트 대체 등)는 문자열판으로 폴백 — 결과는 예전과 같다(audit2611e 가 옛 판본과 대조).
  const noIgnore = ignored.empty === true;
  const ignoredAt = typeof ignored.num === 'function'
    ? (ip, n, vc) => !noIgnore && ignored.num(n, vc)
    : (ip, _n, vc) => ignored(ip, vc);
  const scopeAt = typeof classify.num === 'function' ? (ip, n) => classify.num(n) : (ip) => classify(ip);
  // guestOS 문자열은 VM 수천 대에서 수십 종뿐이다 — 빌드 안에서만 메모한다(호출부가 스프레드로 복사하므로 참조가 새지 않는다).
  const osMemo = new Map();
  const parseOsMemo = (g) => { const k = String(g || ''); let v = osMemo.get(k); if (!v) { v = parseOs(k); osMemo.set(k, v); } return v; };
  // 확인 출처(discovery): 'vcenter'(vCenter 인식) · 'scan'(Ping/TCP 스캔) · 'both'(둘 다).
  // vCenter가 아는 IP가 스캔에도 잡히면 'both'로 표시. (스캔 결과는 1회만 조회해 재사용 — 호출부가 넘긴다)
  // v2.991: IP → 스캔 결과(Set 이 아니라 Map — 호스트명 칸을 VM·호스트 행에도 붙인다. discovery 판정은 예전처럼 .has).
  const scanByIp = new Map();
  for (const s of scanList) { scanByIp.set(s.ip, s); if ((++tick & YIELD_MASK) === 0) yield; }
  const rows = [];
  const count = new Map();
  for (const vm of vms) {
    if ((++tick & YIELD_MASK) === 0) yield;
    const ips = vm.ipAddresses?.length ? vm.ipAddresses : (vm.ipAddress ? [vm.ipAddress] : []);
    for (const ip of ips) {
      const n = ipToNum(ip);
      if (ignoredAt(ip, n, vm.vcenterId)) continue;
      count.set(ip, (count.get(ip) || 0) + 1);
      rows.push({
        ip, ipNum: n, vcenterId: vm.vcenterId, vcenterName: vcName[vm.vcenterId] || vm.vcenterId,
        ownerType: 'vm', serverType: 'VM', ownerName: vm.name, powerState: vm.powerState, guestOS: vm.guestOS,
        ...parseOsMemo(vm.guestOS),
        hostName: vm.host || '', cluster: vm.cluster || '', multiHomed: ips.length > 1, scope: scopeAt(ip, n), owner: vm,
        discovery: scanByIp.has(ip) ? 'both' : 'vcenter',
      });
    }
  }
  for (const h of hosts) {
    if ((++tick & YIELD_MASK) === 0) yield;
    // v2.744(감사 VC-01): 이름이 FQDN 이면 수집기가 실은 관리 IP(mgmtIp)를 쓴다 — ip 열은 그 IP, ownerName·hostName 은 FQDN 그대로.
    const hip = hostLedgerIp(h);
    if (!hip) continue; // 이름도 IP 가 아니고 관리 IP 도 읽지 못했다
    const { ip, n } = hip;
    if (ignoredAt(ip, n, h.vcenterId)) continue;
    count.set(ip, (count.get(ip) || 0) + 1);
    rows.push({
      ip, ipNum: n, vcenterId: h.vcenterId, vcenterName: vcName[h.vcenterId] || h.vcenterId,
      ownerType: 'host', serverType: 'BareMetal', ownerName: h.name, powerState: h.powerState, guestOS: `ESXi ${h.version || ''}`.trim(),
      osName: 'ESXi', osVersion: h.version || '',
      hostName: h.name, cluster: h.cluster || '', multiHomed: false, scope: scopeAt(ip, n), owner: h,
      discovery: scanByIp.has(ip) ? 'both' : 'vcenter',
    });
  }
  // 능동 스캔으로 발견된 IP(물리/기타 서버 등) 병합 — vCenter가 모르는 IP만 추가.
  // 스캔 결과는 특정 vCenter에 속하지 않으므로 vCenter 스코프와 무관하게 '항상' 표시한다.
  // '이미 vCenter가 아는 IP' 판정은 스코프된 rows가 아니라 '전체' vCenter IP 기준으로 한다
  // (스코프를 걸면 다른 vCenter의 IP가 known에서 빠져 스캔으로 오인되는 문제 방지).
  // v2.731: 이력은 행마다 본다(ipHistoryEntry — 맵 전체 복사 없음).
  // 스캔 발견물은 vCenter 귀속(vcenterId)이 없어 scope 로 판정할 수 없다 → 범위 제한 계정에는
  // 병합하지 않는다(전 사이트 네트워크 스캔 노출 차단). 무제한 계정만 스캔 행을 합친다.
  if (!allowed) {
    const known = new Set();
    for (const vm of uniVms) {
      if ((++tick & YIELD_MASK) === 0) yield;
      const ips = vm.ipAddresses?.length ? vm.ipAddresses : (vm.ipAddress ? [vm.ipAddress] : []);
      for (const ip of ips) known.add(ip);
    }
    for (const h of uniHosts) { if ((++tick & YIELD_MASK) === 0) yield; const hip = hostLedgerIp(h); if (hip) known.add(hip.ip); } // v2.744(VC-01): 관리 IP 도 vCenter 가 아는 IP
    const seen = new Set();
    for (const r of rows) seen.add(r.ip);
    // v2.638: 스캔한 에이전트의 데이터센터에 귀속한다(수동 지정 > 자동 — ipam/scanDatacenter.js). 귀속을 판정하지 못한 행은
    //   예전처럼 어느 데이터센터에도 두지 않는다(지어내지 않는다). vCenter 를 고른 조회에서는 **다른 데이터센터에 귀속된** 스캔 행을
    //   빼고, 귀속 없는 행과 그 vCenter 의 데이터센터 행만 보인다. 그 vCenter 에 DataCenter 할당이 없으면 판단할 근거가 없으므로 예전 그대로다.
    const dcMap = currentScanDatacenters(snap.vcenters).map;
    const viewDc = vcenterId ? datacenterOfVcenter(vcenterId) : '';
    for (const sc of scanList) {
      if ((++tick & YIELD_MASK) === 0) yield;
      const n = ipToNum(sc.ip);
      if (ignoredAt(sc.ip, n, '') || known.has(sc.ip) || seen.has(sc.ip) || n == null) continue;
      const agent = sc.agent || SCAN_LOCAL;
      const dc = dcMap.get(String(agent).toLowerCase()) || null;
      if (viewDc && dc?.datacenterId && dc.datacenterId !== viewDc) continue;
      seen.add(sc.ip);
      const hist = ipHistoryEntry(sc.ip);
      const released = hist?.status === 'down';
      count.set(sc.ip, (count.get(sc.ip) || 0) + 1);
      // v2.993(설계 bm-folders §13 ③): 이름 = 역방향 DNS(hostname) → 없으면 정방향 DNS 로 찾은 물리서버 이름(fwdName). 어떻게 찾았는지(nameVia)를 함께 —
      //   둘이 다르면 역방향 이름을 쓰고 'differ' + fwdName 으로 둘 다 보인다(하나로 정하지 않는다).
      const nm = scanNameOf(sc);
      rows.push({
        ip: sc.ip, ipNum: n, vcenterId: '', vcenterName: '(네트워크 스캔)',
        ownerType: 'scanned', serverType: 'Scanned', ownerName: nm.name || sc.ip,
        powerState: released ? 'POWERED_OFF' : 'POWERED_ON', guestOS: '', osName: '', osVersion: '',
        // 역방향만으로 찾은 이름(예전부터의 기본)에는 칸을 더하지 않는다 — 원장 행 · ipam.db 를 정방향 이름이 없을 때 예전과 같게(PERF2611-01)
        hostName: nm.name, ...(nm.via && nm.via !== 'ptr' ? { nameVia: nm.via } : {}), ...(nm.via === 'differ' ? { fwdName: nm.fwd } : {}), cluster: '', multiHomed: false, scope: scopeAt(sc.ip, n),
        openPorts: sc.openPorts || [], services: sc.services || [], lastSeen: sc.lastSeen || null,
        firstSeen: hist?.firstSeen || null, usageStatus: hist?.status || null, released,
        source: 'scan', discovery: 'scan', owner: null,
        scanAgent: agent, datacenterId: dc?.datacenterId || '', datacenterName: dc?.datacenterName || '', dcSource: dc?.source || '',
      });
    }
  }
  // VM/호스트 IP에도 스캔 이력이 있으면 사용 추이를 붙인다(있을 때만).
  for (const r of rows) {
    if ((++tick & YIELD_MASK) === 0) yield;
    const h = ipHistoryEntry(r.ip);
    if (h && r.firstSeen == null) { r.firstSeen = h.firstSeen; r.lastSeen = r.lastSeen || h.lastSeen; r.usageStatus = h.status; }
  }

  // ---- 수동 관리(override) 병합 ----------------------------------------------
  // 운영자가 IP 단위로 부여한 관리 상태(담당자/라벨/디바이스종류/예약 등)를 행에 입힌다.
  // override만 있고 vCenter/스캔 어디에도 없는 IP는 'manual' 행으로 추가해(예약/계획 IP) 함께 관리.
  const overrides = getOverrides();
  const seenAll = new Set();
  for (const r of rows) seenAll.add(r.ip);
  for (const [ip, ov] of Object.entries(overrides)) {
    if ((++tick & YIELD_MASK) === 0) yield;
    if (seenAll.has(ip) || ipToNum(ip) == null) continue;
    if (allowed && ov.claimedVcenterId && !allowed.has(ov.claimedVcenterId)) continue; // 범위 밖 vCenter 귀속 예약 제외
    // 범위 제한 계정에는 vCenter 미귀속(claimedVcenterId 없는) 수동 예약 IP 를 노출하지 않는다
    // (어느 사이트 소속인지 판정 불가 — 스캔 행과 같은 정책).
    if (allowed && !ov.claimedVcenterId) continue;
    if (vcenterId && ov.claimedVcenterId && ov.claimedVcenterId !== vcenterId) continue; // 특정 vCenter에 귀속 예약이면 스코프 존중
    count.set(ip, (count.get(ip) || 0) + 1);
    rows.push({
      ip, ipNum: ipToNum(ip), vcenterId: ov.claimedVcenterId || '', vcenterName: vcName[ov.claimedVcenterId] || '(수동 등록)',
      ownerType: 'manual', serverType: 'Manual', ownerName: ov.label || ov.hostnameOverride || ip,
      powerState: '', guestOS: '', osName: '', osVersion: '',
      hostName: ov.hostnameOverride || '', cluster: '', multiHomed: false, scope: classify(ip),
      discovery: 'manual', owner: null,
    });
  }
  // 교차 vCenter 충돌 탐지 — '전체' 스냅샷 기준(스코프와 무관)으로 한 IP를 둘 이상 vCenter가
  // 주장하면 conflict. (스코프 뷰에서도 충돌을 놓치지 않게 full snapshot으로 계산)
  const vcByIp = new Map();
  for (const vm of uniVms) {   // 유니버스: 무제한=전체, 범위제한=허용 vCenter(범위 밖 conflict 유출 차단)
    if ((++tick & YIELD_MASK) === 0) yield;
    const ips = vm.ipAddresses?.length ? vm.ipAddresses : (vm.ipAddress ? [vm.ipAddress] : []);
    for (const ip of ips) { if (!vcByIp.has(ip)) vcByIp.set(ip, new Set()); if (vm.vcenterId) vcByIp.get(ip).add(vm.vcenterId); }
  }
  for (const h of uniHosts) { const hip = hostLedgerIp(h); if (!hip) continue; if (!vcByIp.has(hip.ip)) vcByIp.set(hip.ip, new Set()); if (h.vcenterId) vcByIp.get(hip.ip).add(h.vcenterId); } // v2.744(VC-01)
  const now = Date.now();

  // 모든 행에 관리 정보를 입힌다 — 필드별 폭포식: IP override(개별 예외) > 대역 정책(대역 기본값) > 자동발견.
  // 예: 정책이 /24를 'dhcp'로 두고, 그 안 한 IP에 owner만 override → 결과 status='dhcp'(정책 보충)+owner=override값.
  const applied = [];
  for (const r of rows) {
    if ((++tick & YIELD_MASK) === 0) yield;
    const ov = overrides[r.ip];
    if (ov && ov.status === 'ignored') continue;        // 게이트: override 명시 숨김(최우선)
    const rp = findPolicy(r.ipNum, vcenterId);           // 적용 대역 정책(없으면 null)
    if (!ov && rp && rp.status === 'ignored') continue;  // 게이트: 정책 대역 숨김(override 없을 때만 — override 있으면 행 유지)

    // 'ignored' 정책은 가시 행(=override로 살아남은 IP)에 어떤 필드도 기여하지 않는다(완전 숨김).
    // erp = 표시에 기여하는 '유효 정책'(ignored면 null). 게이트(위)에서 !ov && ignored는 이미 제거됨.
    const erp = (rp && rp.status !== 'ignored') ? rp : null;
    if (ov || erp) {
      r.mgmtStatus = (ov?.status) || (erp?.status) || '';
      r.owner_ = (ov?.owner) || (erp?.owner) || '';
      r.label = (ov?.label) || (erp?.label) || '';
      r.deviceType = (ov?.deviceType) || (erp?.deviceType) || '';
      r.note = (ov?.note) || (erp?.note) || '';
      // v3.5.0(재설계 묶음 나): IP 용도 · 요청자 · 할당자 — IP 단위 관리상태에만 있다(대역 정책은 이 칸을 갖지 않는다).
      r.ipPurpose = ov?.purpose || ''; r.requester = ov?.requester || ''; r.assigner = ov?.assigner || '';
      r.managed = true;
      r.appliedBy = ov ? 'override' : 'range-policy';
      if (erp) { r.rangePolicyId = erp.id; r.rangePolicySpec = erp.spec; }
      // override 전용 필드(정책 미지원): 예약 만료·호스트명 덮어쓰기
      if (ov) {
        r.reservedUntil = ov.reservedUntil || null;
        if (ov.reservedUntil) {
          const due = Date.parse(ov.reservedUntil);
          if (due < now) r.reservedExpired = true;
          else if (due < now + RESERVE_SOON_MS) r.reservedExpiringSoon = true; // 14일 내 만료 임박
        }
        if (ov.hostnameOverride) r.hostName = ov.hostnameOverride;
      }
      const lbl = (ov?.label) || (erp?.label);
      if (lbl) r.displayName = lbl;
    } else {
      r.appliedBy = 'auto';
    }
    if (!r.displayName) r.displayName = r.hostName || r.ownerName || r.ip;
    // v2.991: 호스트명 칸 — 관리상태의 호스트명(override) > 스캔이 찾은 이름(역DNS > mDNS > NetBIOS). 범위 계정에는 스캔이 찾은 이름을
    //   붙이지 않는다(스캔 결과는 vCenter 귀속이 없다 — 스캔 행을 주지 않는 것과 같은 판정). ipam.db 열(record.js)은 바꾸지 않는다.
    Object.assign(r, netNameFields(allowed ? null : (scanByIp.get(r.ip) || null), ov || null));
    // v2.999: 제조사 · MAC 칸 — 스캔이 본 값(VM · 호스트 행에도). 범위 계정에는 싣지 않는다(호스트명과 같은 판정). ipam.db 열은 그대로.
    if (!allowed) {
      Object.assign(r, netMacFields(scanByIp.get(r.ip) || null, macIpCount, ipHistoryEntry(r.ip)));
      // v3.2.0: DNS 정합성 — 스캔이 역DNS 이름을 정방향으로 다시 물은 결과(VM · 호스트 행에도 — 역방향 레코드가 낡았으면 그 행의 일이다)
      Object.assign(r, dnsFwdFields(scanByIp.get(r.ip) || null));
      // v3.1.0: 충돌 의심 — 그 VM 행에만(스캔 행은 vCenter 가 모르는 IP 라 대조할 NIC 이 없다)
      const cs = r.ownerType === 'vm' ? conflictSuspectOf(r.ip) : null;
      if (cs) r.macConflict = { mac: cs.mac, ...(cs.vendor ? { vendor: cs.vendor } : {}), seen: cs.seen, ...(cs.otherVm ? { otherVm: cs.otherVm.name || cs.otherVm.id } : {}) };
    }
    const vcs = vcByIp.get(r.ip);
    if (vcs && vcs.size > 1) { r.reconcile = 'conflict'; r.conflictVcenters = [...vcs]; }
    else r.reconcile = reconcileOf(r.discovery);
    applied.push(r);
  }

  // 중복 여부는 '가시 행'(ignored 게이트로 숨겨진 행 제외) 기준으로 재계산한다 — 원본 count는
  // 숨김 이전 값이라, 한쪽이 정책/override로 숨겨지면 살아남은 유일 행이 duplicate로 오표시됐다.
  const visCount = new Map();
  for (const r of applied) { if ((++tick & YIELD_MASK) === 0) yield; visCount.set(r.ip, (visCount.get(r.ip) || 0) + 1); }
  for (const r of applied) { if ((++tick & YIELD_MASK) === 0) yield; r.duplicate = (visCount.get(r.ip) || 0) > 1; }
  // v2.603(감사 CEN2603-03): push(...applied) 같은 전개는 원소 수만큼 인자를 만든다 — 약 13만 행을 넘으면 RangeError. 정렬은 새 배열을 만든다.
  // v2.731: 조각 정렬 + 안정 병합(stableSortGen) — 예전 rows.sort(같은 비교)와 결과가 같다.
  const sorted = yield* stableSortGen(applied, byIpNum);

  const byVc = {};
  // v2.638: 스캔으로만 확인된 IP 의 데이터센터별 개수(귀속 없음은 datacenterId '').
  const scanDc = new Map();
  // reconcile(출처 대조) 분포 + 관리상태 분포 + 관리 방식(override/정책/자동) 분포 — 대시보드 요약 카드용.
  const reconCounts = { vcenter: 0, scan: 0, both: 0, manual: 0, conflict: 0 };
  const mgmtCounts = {};
  const appliedCounts = { override: 0, 'range-policy': 0, auto: 0 };
  let managedN = 0; let reservedExpiredN = 0; let reservedSoonN = 0;
  let multiHomedN = 0; let publicN = 0; let privateN = 0;
  for (const r of sorted) {
    if ((++tick & YIELD_MASK) === 0) yield;
    byVc[r.vcenterId] = (byVc[r.vcenterId] || 0) + 1;
    if (r.ownerType === 'scanned') {
      const k = r.datacenterId || '';
      const e = scanDc.get(k) || { datacenterId: k, datacenterName: r.datacenterName || '', count: 0 };
      e.count += 1; scanDc.set(k, e);
    }
    if (reconCounts[r.reconcile] !== undefined) reconCounts[r.reconcile]++;
    if (r.managed) managedN++;
    if (r.mgmtStatus) mgmtCounts[r.mgmtStatus] = (mgmtCounts[r.mgmtStatus] || 0) + 1;
    if (appliedCounts[r.appliedBy] !== undefined) appliedCounts[r.appliedBy]++;
    if (r.reservedExpired) reservedExpiredN++;
    if (r.reservedExpiringSoon) reservedSoonN++;
    if (r.multiHomed) multiHomedN++;
    if (r.scope === 'public') publicN++;
    else if (r.scope === 'private') privateN++;
  }
  let dupIps = 0;
  for (const c of visCount.values()) if (c > 1) dupIps++;
  const out = {
    total: sorted.length,
    multiHomed: multiHomedN,
    // 요약도 행 플래그와 같은 '가시 행' 기준(visCount) — 숨김 이전 count를 쓰면 표에는 중복 0인데
    // 카드에는 중복 N으로 남아 집계-표 불일치가 생긴다.
    duplicateIps: dupIps,
    publicIps: publicN,
    privateIps: privateN,
    conflicts: reconCounts.conflict,
    reconcile: reconCounts,
    managed: managedN,
    unmanaged: sorted.length - managedN,
    reservedExpired: reservedExpiredN,
    reservedExpiringSoon: reservedSoonN,
    mgmtStatus: mgmtCounts,
    appliedBy: appliedCounts,
    byVcenter: Object.entries(byVc).map(([id, c]) => ({ vcenterId: id, vcenterName: vcName[id] || (id || '네트워크 스캔'), scanned: !id, count: c })).sort((a, b) => b.count - a.count),
    scanByDatacenter: [...scanDc.values()].sort((a, b) => b.count - a.count),
    rows: sorted,
  };
  return out;
}

/**
 * Build the per-/24-subnet ledger (Excel-style): each subnet is a sheet with all
 * .0–.255 rows; collected IPs are filled with Purpose(VM/호스트 · 법인 / 클러스터)
 * + Hostname + Notes + power + status. `onlyBase` returns a single subnet.
 */
// 시트 결과 캐시 — 시트 합성(서브넷당 256행 × 수백 시트)이 /subnets·/sheet·xlsx 요청마다
// 반복되던 것을 리비전 키로 1회화. 키는 rows 메모와 동일한 _ipamKey(스냅샷·설정·주석·스캔·
// override·정책 rev 포함) + onlyBase — 시트가 직접 읽는 annotations/policies 변경도 rev 로 무효화된다.
const _sheetCache = new Map();
/**
 * @param {object} [o.ledger] v2.740(F-06): 라우트가 `buildIpamRowsShared` 로 미리 만든 원장 — **지금 입력의 키로 만든 것일 때만** 쓴다
 *   (계산 도중 리비전이 바뀌었으면 무시하고 예전처럼 buildIpamRows 로 만든다 — 섞인 시트를 만들지 않는다).
 * @param {boolean} [o.cache=true] v2.740: 거짓이면 시트를 캐시에 넣지 않는다(라우트가 기다리는 사이 새 세대가 게시됐다 — 옛 세대가 새 세대를 밀어내지 않게)
 */
export function buildSubnetSheets(snap, { vcenterId, onlyBase, allowed = null, ledger = null, cache = true } = {}) {
  const rowsKey = _ipamKey(snap, vcenterId || '', allowed);
  const ck = `${rowsKey}|b:${onlyBase || ''}`;
  const hit = _sheetCache.get(ck);
  if (hit) return hit;
  const pre = ledger && ledger[LEDGER_KEY] === rowsKey ? ledger : null;
  const sheets = buildSubnetSheetsUncached(snap, { vcenterId, onlyBase, allowed, ledger: pre });
  if (cache !== false) putGenerationCache(_sheetCache, ck, sheets);
  return sheets;
}

/*
 * v2.741(감사 LEFT-01 — 재현): 엑셀 내보내기(`/tools/ipam.xlsx`)는 원장을 양보판으로 만든 뒤(v2.740 F-06) 시트 조립을 **동기로** 했다
 *   (합성 /24 400개 · VM 5만 행: 약 350ms 동안 포탈 전체가 멈췄다). 계산은 생성기(`subnetSheetsGen`) 하나이고 두 판이 그것을 돈다 —
 *   동기판(`buildSubnetSheets` — /sheet 단일 /24·옛 호출)은 끝까지 한 번에, 양보판(`buildSubnetSheetsAsync`)은 `sliceMs` 마다 양보한다.
 *   결과는 같다(테스트가 같은 입력으로 대조한다). 원장 계산의 ipamRowsGen 과 같은 모양이다 — 시트 조립을 고칠 때 생성기 하나만 고칠 것.
 */
/**
 * 양보판 시트 조립 — 결과는 `buildSubnetSheets(snap, opts)` 와 같다.
 * @param {object} [opts] buildSubnetSheets 와 같은 인자 +
 * @param {() => boolean} [opts.shouldCache] 끝난 뒤 거짓이면 결과를 돌려주되 캐시에 넣지 않는다(그 사이 새 스냅샷 세대가 게시됐다)
 * @param {number} [opts.sliceMs=10] 이만큼 연속으로 돌았으면 양보
 * @param {object} [opts.stats] 채워 준다 — { yields }
 */
export async function buildSubnetSheetsAsync(snap, { vcenterId, onlyBase, allowed = null, ledger = null, cache = true, shouldCache, sliceMs, stats } = {}) {
  const st = stats && typeof stats === 'object' ? stats : {};
  st.yields = 0;
  const rowsKey = _ipamKey(snap, vcenterId || '', allowed);
  const ck = `${rowsKey}|b:${onlyBase || ''}`;
  const hit = _sheetCache.get(ck);
  if (hit) return hit;
  const okCache = () => cache !== false && (typeof shouldCache !== 'function' || shouldCache());
  // 넘겨받은 원장이 지금 입력의 것이 아니면(계산 도중 관리 입력이 바뀌었다) 동기 buildIpamRows 대신 양보판으로 다시 만든다.
  const led = ledger && ledger[LEDGER_KEY] === rowsKey ? ledger
    : await buildIpamRowsShared(snap, vcenterId || '', allowed, typeof shouldCache === 'function' ? { shouldCache } : {});
  const maybeYield = createYielder(Number.isFinite(sliceMs) && sliceMs > 0 ? sliceMs : 10);
  const it = subnetSheetsGen(snap, { vcenterId, onlyBase, allowed, ledger: led });
  let step = it.next();
  while (!step.done) { await maybeYield(); step = it.next(); }
  st.yields = maybeYield.count();
  const again = _sheetCache.get(ck); // 그 사이 동기판이 같은 입력으로 이미 만들었다 — 한 벌만 남긴다
  if (again) return again;
  if (okCache()) putGenerationCache(_sheetCache, ck, step.value);
  return step.value;
}

function buildSubnetSheetsUncached(snap, opts = {}) {
  const it = subnetSheetsGen(snap, opts);
  let step = it.next();
  while (!step.done) step = it.next();
  return step.value;
}

/** 시트 조립 생성기 — 행 색인 2,048행마다·시트마다 yield 한다(양보 지점일 뿐 결과에는 영향이 없다). 반환값 = 시트 배열. */
function* subnetSheetsGen(snap, { vcenterId, onlyBase, allowed = null, ledger = null } = {}) {
  const scopeVc = vcenterId || ''; // 아래 셀 루프에서 vcenterId가 가려지므로(shadow) 정책 매칭용으로 보존(정규화)
  const { rows } = ledger || buildIpamRows(snap, vcenterId, allowed);
  const byIp = new Map();
  const bases = new Set();
  const basePrefix = onlyBase ? `${onlyBase}.` : null; // 단일 시트 요청은 그 /24만 인덱싱
  let tick = 0;
  for (const r of rows) {
    if ((++tick & 2047) === 0) yield;
    if (r.ipNum == null) continue;
    if (basePrefix && !r.ip.startsWith(basePrefix)) continue;
    const p = r.ip.split('.');
    const base = `${p[0]}.${p[1]}.${p[2]}`;
    bases.add(base);
    if (!byIp.has(r.ip)) byIp.set(r.ip, []);
    byIp.get(r.ip).push(r);
  }
  const baseNum = (b) => { const p = b.split('.').map(Number); return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8); };
  const sortedBases = [...bases].sort((a, b) => baseNum(a) - baseNum(b)).filter((b) => !onlyBase || b === onlyBase);

  const annotations = getAnnotations();
  // v2.771(점검 R6-F2-1 — 재현): 범위 계정의 시트는 형제 라우트와 같은 경계로 가린다 — 칸 메모·태그는 GET /tools/ipam/annotation 과
  //   같은 판정(ipInWriteScope: 소유 vCenter ∩ allowed, 미귀속은 claim ∈ allowed)을 통과한 칸만, 정책은 GET /tools/ipam/policies 와 같이
  //   claim 이 범위 안인 것만. 예전에는 256칸 전부에 annotations[ip] 를, 정책은 전역 정책까지 실어 범위 밖 IP 의 운영자 메모·전역 정책
  //   라벨이 /24 시트(·엑셀 내보내기 — 같은 생성기)로 나갔다. 전체 범위(allowed=null)는 불변. 캐시 키(_ipamKey)에 범위·관리 리비전이 있다.
  let annVisible = null;
  if (allowed) {
    const owners = ipVcenterOwners(snap);
    const ovs = getOverrides();
    annVisible = (ip) => ipInWriteScope(allowed, owners, ip, ovs[ip]?.claimedVcenterId || '');
  }
  const allPolicies = getPolicies().filter((p) => p.enabled !== false
    && (!allowed || (p.claimedVcenterId && allowed.has(p.claimedVcenterId))));
  const sheets = [];
  for (const base of sortedBases) {
    yield;
    const sheetRows = [];
    let used = 0;
    // 이 /24를 (일부라도) 덮는 정책 목록 — 시트 헤더 표시 + 빈 셀 오버레이용.
    const b0 = baseNum(base);
    const sheetPolicies = allPolicies.filter((p) => p.specLo <= (b0 + 255) && p.specHi >= b0
      && (!p.claimedVcenterId || p.claimedVcenterId === scopeVc));
    // 빈 셀 정책 해석은 이 작은 목록만 스캔(전역 findPolicy 254회 호출 회피) — specificity→priority 정렬, ignored 제외.
    const cellPolicies = sheetPolicies.filter((p) => p.status !== 'ignored')
      .sort((a, b) => (a.specSize - b.specSize) || ((b.priority ?? 100) - (a.priority ?? 100)));
    for (let i = 0; i < 256; i++) {
      const ip = `${base}.${i}`;
      const recs = byIp.get(ip) || [];
      let status = 'empty', purpose = '', hostname = '', notes = '', power = '', scope = '', serverType = '', os = '';
      let ipPurpose = '', requester = '', assigner = ''; // v3.5.0: 사람이 넣은 용도 · 요청자 · 할당자(purpose 는 예전 그대로 자동 값)
      let firstSeen = null, lastSeen = null, usageStatus = null;
      let mgmtStatus = '', appliedBy = '', rangePolicySpec = ''; // 관리상태/방식/적용정책
      let owner = null, ownerType = '', vcenterId = '', discovery = ''; // 상세/원격접속/확인출처
      let nameVia = '', fwdName = ''; // v2.993: 스캔 이름 찾은 방법(ptr · fwd · both · differ) · 다를 때 정방향 이름
      if (i === 0) { status = 'network'; purpose = 'Network ID'; }
      else if (recs.length) {
        used++;
        const r = recs[0]; const o = r.owner || {};
        owner = r.owner || null; ownerType = r.ownerType || ''; vcenterId = r.vcenterId || '';
        // 한 IP가 vCenter+스캔 양쪽 rec를 가지면 'both'
        discovery = recs.some((x) => x.discovery === 'both') ? 'both'
          : (recs.some((x) => x.discovery === 'vcenter') && recs.some((x) => x.discovery === 'scan')) ? 'both'
            : (r.discovery || '');
        firstSeen = r.firstSeen || null; lastSeen = r.lastSeen || null; usageStatus = r.usageStatus || null;
        // vCenter가 모르고 능동 스캔으로만 확인된 IP는 'scanned'(스캔 확인)로 구분 표시.
        status = r.released ? 'released'
          : r.serverType === 'Scanned' ? 'scanned'
            : (recs.length > 1 ? 'duplicate' : (r.multiHomed ? 'multihomed' : 'used'));
        hostname = [...new Set(recs.map((x) => x.ownerName))].join(' / ');
        { const sr = recs.find((x) => x.nameVia); if (sr) { nameVia = sr.nameVia; fwdName = sr.fwdName || ''; } }   // v2.993: 스캔 행 이름을 찾은 방법
        serverType = r.serverType === 'BareMetal' ? '베어메탈' : (r.serverType === 'Scanned' ? '스캔' : 'VM');
        os = r.serverType === 'Scanned' ? (r.services || []).join(', ') : [r.osName, r.osVersion].filter(Boolean).join(' ');
        purpose = r.serverType === 'Scanned'
          ? `네트워크 스캔 · 포트 ${(r.openPorts || []).join(',')}`
          : `${serverType} · ${r.vcenterName}${o.cluster ? ` / ${o.cluster}` : ''}`;
        notes = (o.notes || '').split(/\r?\n/)[0] || '';
        // 전원: 행의 powerState 기준(스캔 IP는 owner가 없지만 ping/TCP 응답=살아있음=On).
        power = r.powerState === 'POWERED_ON' ? 'On' : (r.powerState ? 'Off' : '');
        scope = r.scope === 'public' ? '공인' : '사설';
        mgmtStatus = r.mgmtStatus || ''; appliedBy = r.appliedBy || ''; rangePolicySpec = r.rangePolicySpec || '';
        ipPurpose = r.ipPurpose || ''; requester = r.requester || ''; assigner = r.assigner || '';
      } else if (i >= 1 && i <= 254 && cellPolicies.length) {
        // 빈(미사용) 셀이라도 정책이 덮으면 커버리지를 표시(행은 생성하지 않고 셀 메타만).
        const ipn = b0 + i;
        const rp = cellPolicies.find((p) => p.specLo <= ipn && p.specHi >= ipn);
        if (rp) { mgmtStatus = rp.status || ''; appliedBy = 'range-policy'; rangePolicySpec = rp.spec; purpose = `정책: ${rp.label || rp.spec}`; }
      }
      const annRaw = annotations[ip];
      const ann = annRaw && (!annVisible || annVisible(ip)) ? annRaw : null;
      sheetRows.push({ ip, last: i, purpose, ipPurpose, requester, assigner, hostname, ...(nameVia ? { nameVia } : {}), ...(fwdName ? { fwdName } : {}), serverType, os, notes, power, status, scope, firstSeen, lastSeen, usageStatus, discovery, mgmtStatus, appliedBy, rangePolicySpec, owner, ownerType, vcenterId, memo: ann?.memo || '', tags: ann?.tags || [] });
    }
    sheets.push({
      subnet: `${base}.0/24`, base, used, rows: sheetRows,
      policies: sheetPolicies.map((p) => ({ id: p.id, spec: p.spec, status: p.status, label: p.label, priority: p.priority })),
    });
  }
  return sheets;
}

/*
 * v2.733(점검 3회차 C6-01 — 재현): `/tools/ipam/subnets`(V4·관제 콘솔 네트워크 60초 폴링)는 서브넷·base·used 세 값만 쓰는데
 *   예전에는 ① 원장 캐시 키가 스냅샷 세대라 live 에서 입력이 그대로면(v2.619 — store 가 원장 재구성을 건너뛴다) 새 세대의 캐시가
 *   언제나 비어 **폴링마다 원장 전체를 동기로 다시 만들고** ② /24 마다 256행 시트를 조립했다(스캔 0 · VM 6,004 에서 125~185ms,
 *   스캔 5만이면 700~800ms 동안 포탈 전체가 멈췄다). 이제 ① 세대 대신 **원장 입력 지문**(store.ledgerInputSignatureOf — 호출부가 넘긴다)
 *   + vCenter·범위·관리 리비전·데이터센터 귀속으로 기억하고 ② 시트 없이 원장 행에서 /24 별 used 를 직접 센다. 결과는 예전
 *   `buildSubnetSheets(...).map(subnet·base·used)` 와 같다(테스트가 비정규 끝 조각 IP 를 넣어 대조한다):
 *   · 서브넷 = ipNum 이 있는 행의 `ip.split('.')` 앞 세 조각 · 순서 = 처음 나온 순서를 baseNum 으로 안정 정렬
 *   · used = 그 /24 에서 `${base}.${i}`(i = 1..255 — .0 은 네트워크 주소라 세지 않고 .255 는 센다)와 **글자 그대로 같은** 행 IP 의 고유 개수.
 *     시트가 `byIp.get(\`${base}.${i}\`)` 로 찾았으므로 끝 조각이 비정규(예 '05')인 IP 는 세지 않는다 — 그 규칙을 그대로 둔다.
 *   입력 지문이 모르는 입력이 생겨도 SUBNET_MEMO_MAX_AGE_MS 마다 한 번은 다시 센다(store.js LEDGER_FULL_CHECK_MS 와 같은 안전망).
 *   입력 지문을 넘기지 않으면 예전처럼 스냅샷 세대로 기억한다(결과는 같다).
 */
const LAST_OCTETS = new Set(Array.from({ length: 255 }, (_, k) => String(k + 1))); // '1'..'255' — 시트의 `${base}.${i}` 와 같은 글자
const SUBNET_MEMO_MAX_AGE_MS = 10 * 60_000;
const _subnetMemo = new Map(); // key -> { at, list }
const subnetBaseNum = (b) => { const p = b.split('.').map(Number); return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8); };

/** 원장 행 → [{subnet, base, used}] — 시트 조립 없이(순수). 결과는 buildSubnetSheets 의 같은 세 값과 같다. */
export function subnetsFromRows(rows, vcenterId = '', allowed = null) {
  const byBase = new Map(); // base -> Set(끝 조각 — '1'..'255' 중 실제로 있는 것)
  // v3.113(시안 충실도 점검 — 대역 목록 줄의 '법인 · 정책 N · 문제 N'): 같은 행 순회에서 /24 마다 vCenter 이름 · 시트와 같은 '중복' 주소 수를 함께 센다.
  const meta = new Map(); // base -> { vcs: Map(vcenterId → 이름), perIp: Map(끝 조각 → { n: 행 수, first: 첫 행 }) }
  for (const r of rows || []) {
    if (r.ipNum == null) continue;
    const p = r.ip.split('.');
    const base = `${p[0]}.${p[1]}.${p[2]}`;
    let set = byBase.get(base);
    if (!set) { set = new Set(); byBase.set(base, set); meta.set(base, { vcs: new Map(), perIp: new Map() }); }
    // r.ip = base + '.' + 나머지(ipNum 이 있으면 조각이 4개다). 나머지가 '1'..'255' 와 글자 그대로 같을 때만 시트가 그 행을 찾는다.
    const last = r.ip.slice(base.length + 1);
    if (r.ip.startsWith(`${base}.`) && LAST_OCTETS.has(last)) {
      set.add(last);
      const m = meta.get(base);
      const e = m.perIp.get(last);
      if (e) e.n += 1; else m.perIp.set(last, { n: 1, first: r });
      if (r.vcenterId && !m.vcs.has(r.vcenterId)) m.vcs.set(r.vcenterId, String(r.vcenterName || r.vcenterId));
    }
  }
  const pols = subnetPolicyCandidates(vcenterId, allowed);
  return [...byBase.keys()].sort((a, b) => subnetBaseNum(a) - subnetBaseNum(b))
    .map((base) => {
      const m = meta.get(base);
      const vcNames = [...new Set(m.vcs.values())].sort((a, b) => a.localeCompare(b)); // 이름이 같은 vCenter 둘은 한 번만(반증 — vcCount 도 이름 수)
      // 시트 status 'duplicate' 와 같은 판정 — 시트는 그 주소의 첫 행이 해제(released)면 'released', 스캔 행이면 'scanned' 로 먼저 정하고
      // 그 밖에 행이 둘 이상일 때만 'duplicate' 다(subnetSheetsGen). 원장 행 순서가 같아 첫 행도 같다(테스트가 시트와 대조).
      let bad = 0; let rel = 0;
      // v3.135(시안 ① 현황 '사용 중 — VM · 물리 · 스캔만'): 사용 중 주소를 첫 행의 소유 종류로 나눈다(대역 맵 mapCellKind 와 같은 첫 행 ·
      //   해제 이력은 빼서 합이 used - rel = 점유의 대장 몫과 같다 — 시험이 대조). 수동 등록은 따로(man).
      const kinds = { vm: 0, bm: 0, scan: 0, man: 0 };
      for (const e of m.perIp.values()) {
        if (e.first.released) { rel += 1; continue; }   // v3.113(반증 2): 시트 status 'released' — 대장 행이지만 지금 쓰는 주소가 아니다(웹 occOf 가 점유에서 뺀다)
        if (e.n > 1 && e.first.serverType !== 'Scanned') bad += 1;
        const ot = e.first.ownerType;
        if (ot === 'host') kinds.bm += 1; else if (ot === 'vm') kinds.vm += 1; else if (ot === 'manual') kinds.man += 1; else kinds.scan += 1;
      }
      return {
        subnet: `${base}.0/24`, base, used: byBase.get(base).size, ...policyCellCounts(base, byBase.get(base), vcenterId, pols),
        vcNames: vcNames.slice(0, 3), vcCount: vcNames.length, bad, rel, policies: countSubnetPolicies(pols, base, vcenterId),
        kinds, vcIds: [...m.vcs.keys()].sort(), // v3.135: 현황 '법인별' 행을 누르면 그 법인 vCenter 의 대역만(웹이 vcIds 로 고른다)
      };
    });
}

/** 기억한 목록을 내줄 때 — 호출부가 고쳐도 기억이 바뀌지 않게(배열 칸 vcNames 도 새로). */
const copySubnet = (s) => ({ ...s, vcNames: Array.isArray(s.vcNames) ? [...s.vcNames] : [], vcIds: Array.isArray(s.vcIds) ? [...s.vcIds] : [], kinds: s.kinds ? { ...s.kinds } : s.kinds });

/** 대역 목록의 '정책 N' 후보 — 시트(buildSubnetSheets)와 같은 범위 판정: 켜진 정책 · 범위 계정은 claim 이 범위 안인 것만. */
function subnetPolicyCandidates(vcenterId, allowed) {
  return getPolicies().filter((p) => p.enabled !== false && (!allowed || (p.claimedVcenterId && allowed.has(p.claimedVcenterId))));
}
/** 그 /24 를 (일부라도) 덮는 정책 수 — 시트 머리 '이 대역 적용 정책' 과 같은 수(전역 정책은 어느 vCenter 에서나 · 귀속 정책은 그 vCenter 를 볼 때만). */
function countSubnetPolicies(pols, base, vcenterId) {
  const b0 = subnetBaseNum(base);
  const vc = vcenterId || '';
  let n = 0;
  for (const p of pols) if (p.specLo <= (b0 + 255) && p.specHi >= b0 && (!p.claimedVcenterId || p.claimedVcenterId === vc)) n += 1;
  return n;
}

/**
 * v3.5.0(재설계 묶음 나 — 현황의 사용률에 예약 · DHCP 포함): 대장에 없는 호스트 주소(.1~.254) 가운데 대역 정책이 예약 · 폐기예정(rsv) ·
 * DHCP(dhcp)로 잡은 수. 대장에 있는 주소(used)는 세지 않는다 — used + rsv + dhcp ≤ 254 가 늘 성립한다.
 * ⚠ v3.113(시안 충실도 반증 — 재현): 예전에는 전역 색인 findPolicy 로 셌는데 시트의 빈 칸은 **그 시트의 정책 목록**(범위 계정은 claim ∈ allowed ·
 *   귀속 정책은 그 vCenter 를 볼 때만 · 숨김 정책은 빼고 좁은 대역 → priority 순 첫 정책)으로 칠한다 — 범위 계정에 전역 정책을 세고, 숨김 정책이 더 좁게
 *   겹칠 때 '없음' 으로 세어 목록의 n/254 와 대역 머리 · 맵의 수가 달랐다. 이제 시트(subnetSheetsGen 의 cellPolicies)와 같은 규칙 하나로 센다(시험이 대조).
 * @param {Array|null} pols 범위로 좁힌 후보(subnetPolicyCandidates) — 없으면 전체 범위로 만든다
 */
export function policyCellCounts(base, usedLast, vcenterId = '', pols = null) {
  const b0 = subnetBaseNum(base);
  const vc = vcenterId || '';
  const cand = (pols || subnetPolicyCandidates(vc, null))
    .filter((p) => p.specLo <= (b0 + 255) && p.specHi >= b0 && (!p.claimedVcenterId || p.claimedVcenterId === vc) && p.status !== 'ignored')
    .sort((a, b) => (a.specSize - b.specSize) || ((b.priority ?? 100) - (a.priority ?? 100)));
  let rsv = 0; let dhcp = 0;
  if (!cand.length) return { rsv, dhcp };
  for (let i = 1; i <= 254; i += 1) {
    if (usedLast?.has(String(i))) continue;
    const ipn = b0 + i;
    const p = cand.find((x) => x.specLo <= ipn && x.specHi >= ipn);
    if (!p) continue;
    if (p.status === 'dhcp') dhcp += 1;
    else if (p.status === 'reserved' || p.status === 'deprecated') rsv += 1;
  }
  return { rsv, dhcp };
}

/**
 * /24 서브넷 목록(서브넷·base·used).
 * @param {object} [opts]
 * @param {string} [opts.inputSig] 원장 입력 지문(store.ledgerInputSignatureOf(snap)) — 있으면 세대 대신 이것으로 기억한다
 * @param {number} [opts.now] 테스트용 시각
 */
export function listSubnets(snap, vcenterId, allowed = null, opts = {}) {
  vcenterId = vcenterId || '';
  const now = Number.isFinite(opts?.now) ? opts.now : Date.now();
  const head = opts?.inputSig ? `i${opts.inputSig}` : `g${snap?.generatedAt || ''}`;
  const ck = `${head}|${vcenterId}|sc${scopeSig(allowed)}|${ipamRevKey()}${_dcKey(snap, vcenterId, allowed)}`;
  const hit = _subnetMemo.get(ck);
  if (hit && now - hit.at < SUBNET_MEMO_MAX_AGE_MS && now >= hit.at) return hit.list.map(copySubnet);
  const list = subnetsFromRows(buildIpamRows(snap, vcenterId, allowed).rows, vcenterId, allowed);
  putGenerationCache(_subnetMemo, ck, { at: now, list });
  return list.map(copySubnet);
}

/**
 * IPAM 쓰기(override/정책/메모)·범위 가림의 사용자 scope 판정 — 범위 제한 계정이 범위 밖 IP·vCenter 에 쓰거나 그 값을 읽지 못하게.
 *  · allowed=null(무제한/admin): 항상 허용(기존 동작 완전 보존).
 *  · IP 가 vCenter 에 귀속(owners): 그 vCenter 중 하나라도 allowed 면 허용.
 *  · 미귀속 IP(스캔/예약): claimedVcenterId 가 있고 allowed 에 있을 때만 허용(전역 예약은 범위 계정이 못 만듦).
 * v2.771(R6-F2-1): routes/api/ipamExport.js 에서 옮겼다(그 파일은 재수출) — 시트 생성기도 같은 판정 하나를 쓴다.
 */
export const ipInWriteScope = (allowed, owners, ip, claimed) => {
  if (!allowed) return true;
  // v2.595(감사 R2595-01 — 재현): 소유 맵은 정규형 IP 키다. 원문으로 찾으면 '010.37.0.1' 이 '미귀속' 이 되어
  //   claimed 만으로 통과하고, 저장은 정규 키로 되어 범위 밖 IP 의 실제 행에 override·메모가 붙었다.
  //   정규화할 수 없는 표기는 거부(쓰기 대상이 아니다).
  const key = canonIp(ip);
  if (!key) return false;
  const own = owners.get(key);
  if (own && own.size) return [...own].some((v) => allowed.has(v));
  return claimed ? allowed.has(claimed) : false;
};

/**
 * IP → 그 IP 를 주장하는 vCenter id Set(전체 스냅샷, scope 미적용). IPAM **쓰기** 경로의 범위
 * 판정용이다. buildIpamRows 의 vcByIp(159-)는 uniVms(allowed 로 축소)를 쓰지만, 쓰기 판정은
 * '이 IP 가 실제로 어느 vCenter 소속인가'를 전체 기준으로 안 뒤 그것을 사용자 allowed 와 교집합해야
 * 하므로 반드시 unscoped 전체를 순회한다(축소본으로 판정하면 범위 밖 IP 가 '미귀속'으로 보여 우회).
 */
export function ipVcenterOwners(snap) {
  const m = new Map();
  for (const vm of snap.vms || []) {
    const ips = vm.ipAddresses?.length ? vm.ipAddresses : (vm.ipAddress ? [vm.ipAddress] : []);
    for (const ip of ips) { if (!m.has(ip)) m.set(ip, new Set()); if (vm.vcenterId) m.get(ip).add(vm.vcenterId); }
  }
  // v2.744(감사 VC-01): 원장과 같은 호스트 IP 판정(hostLedgerIp) — 원장은 관리 IP 를 그 vCenter 소유로 보이는데 쓰기 판정만 '미귀속' 으로 보면 어긋난다.
  for (const h of snap.hosts || []) { const hip = hostLedgerIp(h); if (!hip) continue; if (!m.has(hip.ip)) m.set(hip.ip, new Set()); if (h.vcenterId) m.get(hip.ip).add(h.vcenterId); }
  return m;
}

/**
 * v2.993(설계 bm-folders §13 ③): 스캔 행 이름과 찾은 방법(순수). via — 'ptr'(스캔이 찾은 이름 — v2.991 부터 역DNS · mDNS · NetBIOS 중 표시 이름) ·
 *   'fwd'(정방향 DNS — 물리서버 이름으로 물어 이 IP) · 'both'(둘이 같은 이름 — 짧은 이름 · 대소문자 무시) · 'differ'(둘이 다름 — 이름은 스캔 이름, fwd 는 따로) · ''(이름 없음).
 */
export function scanNameOf(sc) {
  const p = typeof sc?.hostname === 'string' ? sc.hostname : '';
  const f = typeof sc?.fwdName === 'string' ? sc.fwdName : '';
  const sh = (v) => v.toLowerCase().replace(/\.$/, '').split('.')[0];
  if (p && f) return sh(p) === sh(f) ? { name: p, via: 'both' } : { name: p, via: 'differ', fwd: f };
  if (p) return { name: p, via: 'ptr' };
  if (f) return { name: f, via: 'fwd' };
  return { name: '', via: '' };
}


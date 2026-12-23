// VM 구성 속성 캐시(B10, v2.697) — vCenter 별 · VM moref 별. 인메모리(재시작하면 비고 몇 주기에 걸쳐 다시 찬다 —
// 그동안 vm.cfg 가 없으면 화면은 '수집 중' 이라 말한다. 0·false 로 채우지 않는다).
// 종류(kind): cfg(구성 속성) · dev(장치 위생) · os(v3.54 — 실제 설치 OS · 어플라이언스 제품 정보, inventory/guestDetail.js).
//
// 왜 30초 인벤토리 요청에 싣지 않는가: 속성 16개 × 5,850 VM 은 매 주기 응답을 수 MB 늘리고, 장치 목록은 VM 당 수 KB 라
// 매 주기 수십 MB 다(28 vCenter · RTT 800ms 회선). 구성은 거의 바뀌지 않으므로 **오래된 것부터 주기당 상한만큼**
// 다시 읽는다 — 정상 상태 비용은 (VM 수 ÷ 갱신 주기 ÷ 폴 주기) ≈ 5,850 / 60 ≈ 100 VM/주기.

import { inRetryWindow } from '../util/jsonFileRead.js';   // 갱신 주기 · 쉼 판정 — 시계가 뒤로 가도 그 차만큼 기다리지 않는다(공용 하나)
import { mergeWorkerRows, workerRowOf } from '../collectWorker/sideRows.js';   // 수집 작업자가 수집한 vCenter 의 상태 줄(포탈 자신의 줄이 없을 때만 붙는다)
const _byVc = new Map(); // vcId -> Map(ref -> { cfg, dev })
const _status = new Map(); // vcId -> { cfgAt, devAt, cfgError, devError, cfgFetched, devFetched, backoffUntil }

function vcMap(vcId) {
  let m = _byVc.get(vcId);
  if (!m) { m = new Map(); _byVc.set(vcId, m); }
  return m;
}

/**
 * 이번 주기에 다시 읽을 VM ref — 한 번도 안 읽은 것 먼저, 그다음 오래된 순. kind='cfg'|'dev'.
 * `eligible`(선택) 로 대상을 좁힌다(예: 장치 목록은 템플릿 포함 전부).
 */
export function pickDue(vcId, refs, kind, { now = Date.now(), periodMs, max }) {
  const m = vcMap(vcId);
  const due = [];
  for (const ref of refs) {
    const e = m.get(ref)?.[kind];
    const at = e?.at || 0;
    if (!at || !inRetryWindow(now, at + periodMs, periodMs)) due.push([ref, at]);   // 디버깅 4회차: 읽은 때가 지금보다 뒤면(시계가 앞섰다 바로잡힘) 그 차만큼 다시 읽지 않던 것 — 공용 판정
  }
  due.sort((a, b) => a[1] - b[1]);
  return due.slice(0, Math.max(0, max)).map((x) => x[0]);
}

export function put(vcId, ref, kind, value) {
  const m = vcMap(vcId);
  const e = m.get(ref) || {};
  e[kind] = value;
  m.set(ref, e);
}

export function get(vcId, ref) { return _byVc.get(vcId)?.get(ref) || null; }

/**
 * v3.69(실제 OS 3단계 반증 5회차 E4): moref 가 **다른 VM** 을 가리키게 됐으면(같은 주소로 vCenter 재구축 · moref 재사용) 그 moref 의 항목을 통째로 버린다.
 *   캐시는 moref 로만 키를 잡아, 재구축 뒤 옛 VM 의 구성 · 장치 · Tools 보고가 새 VM 에 붙었고(최대 갱신 주기 동안) 실제 OS 기록기가 그것을 'OS 변경' 이력으로 굳혔다(200대 중 거짓 160행).
 *   항목에 처음 붙일 때의 instanceUuid 를 적어 두고, 다르면 버린다(다음 주기에 '한 번도 안 읽은 것' 으로 먼저 다시 읽는다). uuid 를 못 읽으면 판단하지 않는다(그대로 쓴다).
 * @returns {boolean} 그 moref 의 항목을 써도 되는가
 */
export function checkRefUuid(vcId, ref, uuid) {
  if (typeof uuid !== 'string' || !uuid) return true;
  const m = _byVc.get(vcId);
  const e = m?.get(ref);
  if (!e) return true;
  if (e._uuid == null) { e._uuid = uuid; return true; }
  if (e._uuid === uuid) return true;
  m.delete(ref);
  return false;
}

/** 그 vCenter 캐시에서 한 종류(kind)만 버린다 — 그 종류의 수집을 끈 뒤 옛 값이 지금 값처럼 실리지 않게(점검 5회차 · os). 버린 수. */
export function dropKind(vcId, kind) {
  const m = _byVc.get(vcId);
  if (!m) return 0;
  let n = 0;
  for (const e of m.values()) if (e[kind] !== undefined) { delete e[kind]; n += 1; }
  return n;
}

/** 인벤토리에서 사라진 VM 의 항목을 버린다(누수 방지 — v2.550.3 '대상 목록 기준 정리' 규약). */
export function prune(vcId, liveRefs) {
  const m = _byVc.get(vcId);
  if (!m) return 0;
  const live = liveRefs instanceof Set ? liveRefs : new Set(liveRefs);
  let n = 0;
  for (const ref of m.keys()) if (!live.has(ref)) { m.delete(ref); n += 1; }
  return n;
}

export function setStatus(vcId, patch) { _status.set(vcId, { ...(_status.get(vcId) || {}), ...patch }); }
export function statusOf(vcId) { return _status.get(vcId) || null; }
/**
 * 화면용 — 이 포탈이 직접 수집한 상태가 없으면 수집 작업자가 보낸 줄을 준다(수집 작업자 1단계 점검 P-M1: 실제 OS 수집 점검 화면이 statusOf 를 직접 읽어
 * 작업자가 수집하는 vCenter 는 '수집 기록 없음' 으로 보였다). 수집 로직(vmcfg/collect.js)은 statusOf 를 쓴다 — 작업자 줄을 자기 상태로 오해하지 않게.
 */
export function statusViewOf(vcId) { return _status.get(vcId) || workerRowOf('vmcfg', vcId) || null; }

/** 상태 요약(서비스 점검·엣지 로그 표용) — vCenter 별 캐시 크기·마지막 갱신·오류. 자격증명 없음. */
export function vmCfgStatus() {
  const vcenters = [];
  for (const [vcId, m] of _byVc) {
    let cfg = 0; let dev = 0; let os = 0;
    for (const e of m.values()) { if (e.cfg) cfg += 1; if (e.dev) dev += 1; if (e.os) os += 1; }
    vcenters.push({ vcenterId: vcId, vms: m.size, cfg, dev, os, ...(_status.get(vcId) || {}) });
  }
  mergeWorkerRows('vmcfg', vcenters);
  return { vcenters: vcenters.slice(0, 64), omitted: Math.max(0, vcenters.length - 64) };
}

/** v2.720(감사 S1-01): 그 vCenter 의 캐시를 통째로 버린다 — 삭제됐거나 접속처가 바뀌었다(hostcfg/cache.js syncVcConfigCaches). */
export function dropVcCache(vcId) { _byVc.delete(vcId); _status.delete(vcId); }

export function _resetVmCfgCache() { _byVc.clear(); _status.clear(); }

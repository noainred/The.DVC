/**
 * collectWorker/sideRows.js — 작업자가 수집한 vCenter 의 '구성 캐시 상태 줄' 보관(포탈 쪽 · 순수 — 다른 모듈을 불러오지 않는다).
 *
 * 왜: vCenter 수집은 돌려주는 스냅샷 말고도 구성 캐시(VM 구성 · 호스트 구성 · 경합 · 경로 · 데이터스토어 · 클러스터 · 태그)를 채운다.
 *   캐시의 **데이터**는 같은 주기에 스냅샷 객체에 붙어 돌아오지만(h.hcfg · vm.cfg …), 각 캐시의 **상태 줄**(마지막 갱신 · 오류 · 개수 — 서비스 점검과
 *   화면 머리말이 읽는다)은 수집한 프로세스의 모듈 상태에만 있다. 작업자가 수집하면 포탈에서 그 줄이 비므로, 작업자가 결과와 함께 보낸 줄을 여기에 두고
 *   각 모듈의 `…Status()` 가 자기 줄 뒤에 붙인다(mergeWorkerRows). 포탈이 그 vCenter 를 직접 수집하면(작업자 꺼짐 · 안전 복귀) 자기 줄이 생기고 이 줄은 가려진다.
 */
export const SIDE_KINDS = Object.freeze(['vmcfg', 'hostcfg', 'contention', 'storpath', 'dscfg', 'clustercfg', 'tags']);
const _rows = new Map();   // vcId → { kind → row }

/** 작업자가 보낸 한 vCenter 의 상태 줄 묶음을 넣는다(통째로 바꾼다). 아는 종류 · 평범한 객체만 받는다. */
export function putWorkerRows(vcId, rows, worker = null) {
  const id = String(vcId ?? '');
  if (!id) return;
  const out = {};
  for (const k of SIDE_KINDS) {
    const r = rows?.[k];
    if (r && typeof r === 'object' && !Array.isArray(r)) out[k] = { ...r, vcenterId: id, ...(worker ? { worker: String(worker).slice(0, 32) } : {}) };
  }
  _rows.set(id, out);
}
/** 그 모듈의 상태 목록 뒤에, 포탈 자신의 줄이 없는 vCenter 의 작업자 줄을 붙인다(제자리에서). */
export function mergeWorkerRows(kind, list) {
  const have = new Set(list.map((x) => String(x?.vcenterId)));
  for (const [id, rows] of _rows) if (rows[kind] && !have.has(id)) list.push(rows[kind]);
  return list;
}
/** 한 vCenter 의 그 종류 작업자 줄(없으면 null) — 'vCenter 하나의 상태' 를 직접 읽는 화면용(목록이 아니라 한 줄을 묻는 곳: routes/admin/opsSettings.js). */
export function workerRowOf(kind, vcId) { return _rows.get(String(vcId ?? ''))?.[kind] || null; }
/** 삭제됐거나 접속처가 바뀐 vCenter 의 줄을 버린다(hostcfg/cache.js CACHE_DROPPERS). */
export function dropWorkerRows(vcId) { _rows.delete(String(vcId ?? '')); }
export function workerRowIds() { return [..._rows.keys()]; }
export function _resetWorkerRows() { _rows.clear(); }

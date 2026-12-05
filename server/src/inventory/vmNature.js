/**
 * inventory/vmNature.js — VM 성격(어플라이언스 · 일반 VM) 판정 **한 벌**(v3.80 · 설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로').
 *
 *   자동 판정 = vCenter 제품 정보(config.vAppConfig.product — 살아 있는 vm.gos.vapp · 저장소 vapp_*) — 있으면 어플라이언스.
 *   수동 지정 = 관리자가 정한 성격(inventory/natureManual.js — vm-nature-manual.json) — 있으면 자동 판정보다 앞선다(양방향 · 결정 ①).
 *   Summary 합계 · VM 목록(osActual) · 점검 카드(osProbe)가 이 함수 하나를 쓴다 — 셋의 어플라이언스 수가 어긋나지 않게(지금까지 두 곳이 따로 `!!vapp` 를 봤다).
 *   시스템 VM(config.managedBy)은 다른 축이다 — 여기서는 어플라이언스인가만 정한다(목록의 '시스템 VM' 표시는 부르는 쪽).
 *
 * 열쇠 = vCenter id + instanceUuid(결정 ⑤). instanceUuid 를 읽지 못한 VM(REST 수집 · 자리표시 'vm:')은 지정할 수 없다 — moref 는 다시 쓰여(재등록 · 재구축)
 *   그 번호를 받은 다른 VM 에 지정이 붙는다. 이름으로 어플라이언스를 추측하지 않는다(real-os README §4-1).
 * 순수 모듈 — 저장 · 파일을 모른다(지정 목록은 Map 으로 받는다).
 */

export const MANUAL_NATURES = Object.freeze(['appliance', 'general']);
/** instanceUuid 모양 — 중앙 정제(routes/central.js INSTANCE_UUID_RE)와 같은 글자 · 숫자 · '_' · '-' 64자 이내. */
const UUID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 수동 지정 열쇠에 쓰는 VM 고유 ID — 없거나 모양이 다르면 null(지정할 수 없다). */
export function natureUuidOf(vm) {
  const u = typeof vm?.instanceUuid === 'string' ? vm.instanceUuid.trim() : '';
  return u && !u.startsWith('vm:') && UUID_RE.test(u) ? u : null;
}
export const natureKey = (vcenterId, uuid) => `${vcenterId}\n${uuid}`;

const productOk = (p) => !!(p && typeof p === 'object' && (p.name || p.vendor));

/**
 * 성격 하나 정하기(순수).
 * @param {{name?:string|null, vendor?:string|null, version?:string|null}|null} product  자동 판정 근거(제품 정보 — 없으면 null)
 * @param {{nature:string, product?:string|null}|null} manual  수동 지정(없으면 null · 모르는 성격은 없는 것으로)
 * @returns {{ appliance:boolean, auto:'appliance'|'general', manual:'appliance'|'general'|null, same:boolean, product:object|null, autoProduct:object|null, entry:object|null }}
 *   product = 화면에 보일 제품(수동 어플라이언스에 제품 이름을 적었으면 그것 · 아니면 자동 판정의 제품) · same = 지정이 자동 판정과 같음(지워도 판정이 같다 — '정리 대상')
 */
export function decideNature(product, manual) {
  const autoProduct = productOk(product) ? product : null;
  const auto = autoProduct ? 'appliance' : 'general';
  const m = manual && MANUAL_NATURES.includes(manual.nature) ? manual.nature : null;
  const appliance = m ? m === 'appliance' : auto === 'appliance';
  const named = m === 'appliance' && typeof manual.product === 'string' && manual.product.trim() ? { name: manual.product.trim(), vendor: null, version: null, manual: true } : null;
  return { appliance, auto, manual: m, same: m != null && m === auto, product: appliance ? (named || autoProduct) : null, autoProduct, entry: m ? manual : null };
}
/** 지정의 판 — max(지정 시각, 다시 확인한 시각). 화면이 본 판과 다르면 쓰기를 거절한다(natureManual.js). */
export const natureRevOf = (e) => (e ? Math.max(Number(e.at) || 0, Number(e.reviewedAt) || 0) : null);

/**
 * 스냅샷 VM 하나의 성격 — natures(Map: natureKey → 지정)에서 그 VM 의 지정을 찾아 decideNature 에 넘긴다.
 * natures 가 없으면(지정 목록을 넘기지 않은 호출 · 시험) 자동 판정만.
 */
export function natureOfVm(vm, product, natures, dup = null) {
  const u = natures instanceof Map && natures.size ? natureUuidOf(vm) : null;
  const k = u && vm?.vcenterId != null ? natureKey(String(vm.vcenterId), u) : null;
  // 반증 E B1 · 5축 L7: 같은 vCenter 에 같은 고유 ID 의 VM 이 둘이면 그 지정이 누구 것인지 모른다 — 어느 쪽에도 붙이지 않는다(기록기도 그 열쇠를 쓰지 않는다)
  const m = k && !(dup && dup.has(k)) ? natures.get(k) || null : null;
  return decideNature(product, m);
}
/**
 * 고유 ID 가 겹친 열쇠(같은 vCenter 안 — 정상이면 없다). 집계마다 VM 집합에서 한 번 만든다(O(N)) — 열쇠에 vCenter 가 들어 있어 범위(vCenter 단위)로 거른 집합에서도 같다.
 * @returns {Set<string>|null} 겹친 것이 없으면 null
 */
export function natureDupKeys(vms) {
  const seen = new Set(); let dup = null;
  for (const vm of Array.isArray(vms) ? vms : []) {
    const u = natureUuidOf(vm); if (!u || vm?.vcenterId == null) continue;
    const k = natureKey(String(vm.vcenterId), u);
    if (seen.has(k)) (dup ||= new Set()).add(k); else seen.add(k);
  }
  return dup;
}

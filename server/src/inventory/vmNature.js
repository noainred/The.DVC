/**
 * inventory/vmNature.js — VM 성격(어플라이언스 · 일반 VM) 판정 **한 벌**(v3.80 · 설계 docs/design/real-os-nature · 사용자 컨펌 2026-12-06 '모두 제안대로').
 *
 *   자동 판정 = vCenter 제품 정보(config.vAppConfig.product — 살아 있는 vm.gos.vapp · 저장소 vapp_* — autoProductOf 하나) — 있으면 어플라이언스 · 읽지 못했으면 모름.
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

/** 지정할 때 본 OS(지정 항목의 seenOs · osActual.seenOf 의 label — 판정 열쇠 글)의 길이 상한. */
export const SEEN_OS_MAX = 300;
/** 저장소 행(vm_os_latest.vapp_name)의 '제품 정보를 읽지 못함' 표지 — NULL 은 '읽었고 없음'(osRecorder 가 쓴다 · osDb.js 스키마 주석). */
export const VAPP_UNREAD = '';
/**
 * 자동 판정의 근거(제품 정보) 고르기 **한 벌** — Summary · VM 목록(osActual.pickVmOs) · 점검 카드(osProbe)가 쓴다.
 *   제품 정보는 Tools 보고가 아니라 vCenter 설정값이라 OS 원문의 출처와 무관하다 — '제품 정보를 읽었는가' 로만 가른다(디버깅 3회차: 출처로 가르다 양쪽으로 틀렸다 —
 *   읽기 거부를 '없음' 으로 읽어 지정이 '지워도 판정이 같습니다' 가 됐고, 지금 '없음' 이라고 읽은 VM 을 저장된 옛 제품으로 어플라이언스라 했다):
 *   ① 지금 읽은 제품(vm.gos.vapp) → 그것
 *   ② 지금 읽었고 없음(vm.gos 가 있고 읽기 거부가 아님 — 수집은 제품 정보를 늘 묻는다: guestDetail.gosPaths) → null
 *   ③ 그 밖(수집 전 · 읽기 거부 · REST 수집)은 저장소의 마지막 제품 정보 — 저장된 '없음'(NULL)이면 null
 *   ④ 저장 행도 없거나 저장소를 못 읽거나 저장 행도 '읽지 못함' → undefined(**모름** — 없음이 아니다).
 *      지금 읽기가 거부된 VM 은 저장된 NULL 도 모름이다 — 3.123 까지는 거부도 NULL 로 적었고, 거부가 이어지는 동안은 그 칸을 고쳐 쓰지 않아 스스로 풀리지 않는다(디버깅 4회차)
 * @param {object|null} gos  스냅샷의 vm.gos(REST 로 받은 VM 은 null 로 넘긴다)
 * @param {(() => object|null|undefined)|null} [rowOf]  저장소 행 — 필요할 때만 부른다
 * @returns {{name:string|null, vendor:string|null, version:string|null}|null|undefined}
 */
export function autoProductOf(gos, rowOf = null) {
  const of = (name, vendor, version) => (name || vendor ? { name: name || null, vendor: vendor || null, version: version || null } : null);
  const g = gos && typeof gos === 'object' ? gos : null;
  const live = g?.vapp && typeof g.vapp === 'object' ? of(g.vapp.name, g.vapp.vendor, g.vapp.version) : null;
  if (live) return live;
  if (g && g.vappUnreadable !== true) return null;
  const r = typeof rowOf === 'function' ? rowOf() : null;
  if (!r) return undefined;
  return of(r.vapp_name, r.vapp_vendor, r.vapp_version) || (r.vapp_name === VAPP_UNREAD || g ? undefined : null);   // 여기까지 온 g 는 읽기 거부뿐이다
}

/**
 * 성격 하나 정하기(순수).
 * @param {{name?:string|null, vendor?:string|null, version?:string|null}|null|undefined} product  자동 판정 근거(제품 정보 — null 은 '없음' · **undefined 는 '읽지 못함'**)
 * @param {{nature:string, product?:string|null}|null} manual  수동 지정(없으면 null · 모르는 성격은 없는 것으로)
 * @returns {{ appliance:boolean, auto:'appliance'|'general'|null, manual:'appliance'|'general'|null, same:boolean, changes:boolean, product:object|null, autoProduct:object|null, entry:object|null }}
 *   auto null = 제품 정보를 읽지 못해 자동 판정을 모른다(지정이 없으면 일반 VM 으로 센다) ·
 *   same = 지정이 자동 판정과 같음(지워도 판정이 같다 — '정리 대상'. 자동 판정을 모르면 같다고 하지 않는다) ·
 *   changes = 지정이 지금 판정을 바꾼다(지정이 없을 때 포탈이 쓸 판정과 다르다 — Summary · 점검 카드가 세는 '수동 지정') ·
 *   product = 화면에 보일 제품(수동 어플라이언스에 제품 이름을 적었으면 그것 · 아니면 자동 판정의 제품)
 */
export function decideNature(product, manual) {
  const autoProduct = productOk(product) ? product : null;
  const auto = autoProduct ? 'appliance' : product === undefined ? null : 'general';
  const m = manual && MANUAL_NATURES.includes(manual.nature) ? manual.nature : null;
  const appliance = m ? m === 'appliance' : auto === 'appliance';
  const named = m === 'appliance' && typeof manual.product === 'string' && manual.product.trim() ? { name: manual.product.trim(), vendor: null, version: null, manual: true } : null;
  return { appliance, auto, manual: m, same: m != null && m === auto, changes: m != null && (m === 'appliance') !== (auto === 'appliance'),
    product: appliance ? (named || autoProduct) : null, autoProduct, entry: m ? manual : null };
}
/** 판으로 받을 수 있는 수(안전한 정수 · 2^52 미만 — 손으로 적은 큰 값에 +1 을 거듭해도 같은 수가 되지 않게). */
export const NATURE_REV_MAX = 2 ** 52;
export const natureRevNum = (v) => { const n = typeof v === 'number' ? v : Number.NaN; return Number.isSafeInteger(n) && n > 0 && n < NATURE_REV_MAX ? n : null; };
/** 지정이 마지막으로 정해진 시각 — max(지정 시각, 다시 확인한 시각)(벽시계). '1년 넘음' · '지정 뒤 OS 가 바뀜' 판정의 기준(natureView · Summary). */
export const natureBaseOf = (e) => (e ? Math.max(Number(e.at) || 0, Number(e.reviewedAt) || 0) : null);
/**
 * 지정의 판 — 쓰기마다 오르는 번호(rev · natureManual.js 가 낸다). 화면이 본 판과 다르면 쓰기를 거절한다.
 *   판은 **시각이 아니다**(반증 E 2회차 N3: 판과 지정 시각이 한 칸이라 파일의 lastRev 가 미래면 새 지정의 시각이 하루 미래로 적혔다) — 화면 날짜 · 기한에 쓰지 않는다.
 *   판이 없는 항목(손으로 적은 파일)은 기준 시각을 판으로 본다.
 */
export const natureRevOf = (e) => (e ? (natureRevNum(e.rev) ?? natureBaseOf(e)) : null);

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

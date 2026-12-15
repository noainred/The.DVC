/**
 * svcmon/svcmonAccess.js — Monitoring 화면의 **'전체 범위 관리자'** 판정(v2.932 점검 D1-09).
 *
 * 서버 게이트 `adminOnly + fullScopeOnly`(routes/svcmon/shared.js · routes/admin/shared.js fullScopeOnlyWith → auth/scope.js scopedVcenterIds)와
 * 같은 기준을 화면이 **한 군데**에서 계산한다. 예전에는 Monitoring 설정 › 알림 · 설정 연동이 `role === 'admin'` 만 봐서 범위가 지정된 admin 에게
 * 체크박스·저장이 열려 있었고(누르면 403), 개요 배너(SvcMonitor) · 등록 마법사(BulkTab)는 vCenter 범위만 봐 지역(regions) 범위 admin 을 놓쳤다.
 *   · 범위: scopedVcenterIds 는 vcenters 와 regions 가 **둘 다 비었을 때만** 전체다.
 *   · 데모 계정(mock): 요청 문맥 역할은 admin 이지만 조회·저장이 막힌다(auth/demoGuest.js READ_DENY · SAFE_ACTIONS 밖) — 버튼을 열지 않는다.
 * 화면 판정은 UX 게이팅일 뿐이다 — 진실은 서버 게이트다.
 */
/**
 * 설정 연동 1회차 P1(재현): 서버 쓰기 게이트는 조회 **와 쓰기** 범위가 모두 전체일 때만 통과한다(auth/scope.js isFullReadWriteScope —
 *   fullScopeOnlyWith 의 쓰기 판정). 예전 화면 판정은 조회 범위만 봐 쓰기 범위(writeVcenters)가 일부인 관리자에게 버튼 · 스위치를 열었다(누르면 403).
 *   writeVcenters 가 비었으면 쓰기 범위 = 조회 범위(서버 writeScopedVcenterIds 와 같은 뜻)다.
 */
export function isFullReadWriteScopeOf(me) {
  const sc = me?.scope || {};
  const has = (v) => Array.isArray(v) && v.length > 0;
  return !has(sc.vcenters) && !has(sc.regions) && !has(sc.writeVcenters);
}

/**
 * 설정 연동 1회차 P1 후속(자체 점검): **조회만** 전체 범위인 관리자 — 서버 GET 게이트(fullScopeOnly 는 GET 에 쓰기 범위를 보지 않는다)와
 *   `/state` 의 settingsDrift(fullAddr = 관리자 판본 + 조회 범위 전체)와 같은 기준. 읽기 정보(배너)는 이것으로, 그 안의 쓰기 버튼은 isFullScopeAdmin 으로 연다.
 */
export function isFullReadScopeAdmin(me) {
  if (!me || me.role !== 'admin' || me.demoGuest === true) return false;
  const sc = me.scope || {};
  const has = (v) => Array.isArray(v) && v.length > 0;
  return !has(sc.vcenters) && !has(sc.regions);
}

export function isFullScopeAdmin(me) {
  if (!me || me.role !== 'admin' || me.demoGuest === true) return false;
  return isFullReadWriteScopeOf(me);
}

/**
 * v2.988: '전체 범위 편집자' — 서버 게이트 `canEdit + fullScopeOnly`(사용/중지 일괄 · 시험 점검 · 지금 한 번 점검)와 같은 기준.
 *   v2.960 은 사용/중지 스위치를 역할만 보고 열어 범위가 지정된 operator 가 누르면 403 이었다.
 */
export function isFullScopeEditor(me) {
  if (!me || !(me.role === 'admin' || me.role === 'operator') || me.demoGuest === true) return false;
  return isFullReadWriteScopeOf(me);
}

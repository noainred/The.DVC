// loadErrorText.js — 결정(56~75 남긴 것) G2: 설정 · 저장소 파일을 못 읽은 동안의 화면 표지 문구(순수 — vitest 가 고정한다).
//   서버 공용 로더(server/src/util/jsonFileLoad.js)의 표지 `{ reason, at, readError }` 를 받는다. reason 은 서버가 만든 요약이다(파일 조각 없음 —
//   읽기 오류면 '다시 읽고 풀린다' 는 안내까지 들어 있다). 손상이면 풀 방법(서비스 점검 확정 · 보존본 복구)을 덧붙인다.
//   ⚠ 주기 · 간격 숫자를 화면에 박지 않는다(서버 reason 이 말한다) · 문구에 백틱 금지.

/** 표지 → 한 줄 문구. 표지가 없으면 ''. effect = 그동안 화면 값에 생기는 일(예: '수동 분류가 빠진 자동 분류로 보입니다'). */
export function loadErrorText(what, le, effect = '') {
  if (!le || typeof le !== 'object') return '';
  const why = typeof le.reason === 'string' && le.reason.trim() ? le.reason.trim().slice(0, 240) : '파일을 읽지 못했습니다';
  const fix = le.readError ? '' : ' 서비스 점검에서 기본값으로 확정하거나 손상 보존본을 되돌리세요.';
  return `${what} — ${why}.${fix}${effect ? ` ${effect}` : ''} 그동안 저장은 거절합니다.`;
}

/**
 * 128회차(123회차가 남긴 ‘손상본 보존’ 문구): 못 읽은 사유별 **조치** 한 줄 — 화면 30여 줄이 사유를 가리지 않고 ‘손상본은 .corrupt 로 보존했습니다 · 보존본을 되돌리세요’ 라고만 말했다.
 *   읽기 오류(readError — 권한 · 소유자 · 디스크)는 원본이 제자리에 있어 **보존본이 없고** 서비스 점검에서 확정할 수도 없다. 서버가 표지에 readError 를 싣는 화면만 이 함수를 쓴다.
 * @param {object|null} le  표지 `{ reason, readError }`
 * @param {{ corrupt?:string }} [o]  손상일 때의 조치 문구(화면마다 있던 문장을 그대로 넘긴다)
 */
export function unreadFixText(le, { corrupt = '서비스 점검에서 기본값으로 확정하거나 손상 보존본을 되돌리세요.' } = {}) {
  if (!le || typeof le !== 'object') return '';
  return le.readError === true
    ? '읽기 오류라 손상 보존본은 없습니다 — 원본은 그대로 있으니 파일 권한 · 소유자 · 디스크를 확인하세요(읽히면 풀립니다).'
    : corrupt;
}

/**
 * 랙 17회차 F1(재현 — Bareos 화면): 못 읽은 표지 배너의 괄호 말 '(손상본 보존)' 을 오류 종류로 — 읽기 오류(EACCES · EIO · EISDIR)는 원본을 옮기지 않아
 *   **보존본이 없다**(그룹 탭이 'EISDIR' 사유 옆에 '손상본 보존' 을 붙였다). 서버 `util/registryCore.js unreadableNote({short:true})` 와 같은 뜻의 화면 판(문구는 화면용).
 * @param {object|null} le  표지 객체 `{ readError }`(없으면 null) · @param {boolean} [readError]  표지가 불리언뿐인 응답의 따로 실린 값(`groupsReadError` 등)
 * @returns {string}  괄호 안에 넣을 짧은 말
 */
export function keptNote(le, readError = false) {
  const rd = readError === true || (!!le && typeof le === 'object' && le.readError === true);
  return rd ? '읽기 오류 — 원본은 그대로 · 파일 권한 · 소유자 · 디스크 확인' : '손상본 보존';
}

/**
 * 화면 반증 11c S11c-2: 저장소 503(registryUnreadable)의 안내 줄 — 읽기 오류(readError — 권한 · 소유자 · 디스크)면 '손상 · 초기화' 를 말하지 않는다.
 *   서버는 읽기 오류에 초기화를 권하지 않고(canReset:false) 409 로 거절한다 — 예전 화면은 503 이면 늘 '손상돼 … 초기화는 전체 범위 관리자만' 이라 전체 범위 관리자에게 틀린 안내였다.
 *   사유 · 다시 읽는 간격은 서버 reason(ErrorBox)이 말한다(숫자를 화면에 박지 않는다).
 * @param {object|null} body  503 응답 본문 `{ canReset, readError, mixed }`
 * @param {{ corrupt: string }} o  손상일 때의 안내 문장(화면마다 있던 것)
 * @returns {{ text: string, reset: boolean, adminOnly: boolean }}  reset = 초기화 단추 · adminOnly = '전체 범위 관리자만' 줄
 */
export function storeUnreadNote(body, { corrupt }) {
  const b = body && typeof body === 'object' ? body : {};
  // 화면 반증 11d S11d-4: 두 파일 중 하나는 읽기 오류 · 하나는 손상(mixed)이면 '손상이 아니다' 라고 말하지 않는다 — 읽기 오류를 먼저 고치게 하고, 그 뒤에 손상 조치를 말한다.
  if (b.mixed === true) return { text: '저장소 파일 중 하나는 읽지 못했고(권한 · 소유자 · 디스크 — 그 원본은 그대로) 다른 하나는 손상입니다. 읽기 오류를 먼저 고치십시오 — 잠시 뒤(서버가 다시 읽는 간격) 새로고침하면 손상 파일만 남고, 그때 백업 복원이나 초기화(전체 범위 관리자)를 할 수 있습니다.', reset: false, adminOnly: false };
  // 11d S11d-6: '새로고침하면 풀립니다' 는 곧바로가 아니다 — 서버는 정해진 간격마다 다시 읽는다(간격 숫자는 서버 사유가 말한다).
  if (b.readError === true) return { text: '파일을 읽지 못한 것(권한 · 소유자 · 디스크)이라 내용이 손상된 것이 아니고 원본은 그대로입니다 — 초기화할 일이 아닙니다. 고친 뒤 잠시 지나(서버가 다시 읽는 간격) 새로고침하면 풀립니다.', reset: false, adminOnly: false };
  const reset = b.canReset === true;
  return { text: String(corrupt || ''), reset, adminOnly: !reset };
}

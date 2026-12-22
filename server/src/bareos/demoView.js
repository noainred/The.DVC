/**
 * bareos/demoView.js — 데모 계정의 Bareos 판본: **데모 Director 만**(보안 잔여 11-27 G7 — 화면 관찰).
 *
 * 배경: 도구 키 bareos-backup 은 adminOnly 라 operator 판본이 없고, 데모 계정(mock 모드 내장 계정)은 요청 문맥이 role admin 이다.
 *   L7(반증 2회차 S-1)은 백업 대상 원장 행만 데모 대상(demo:true)으로 걸렀다 — 그래서 사람이 등록한 Director 'bd-realq' 가 목록의 Director 칩(조회 실패) ·
 *   백업 그룹 탭의 법인 선택('vCenter · Bareos bd-realq') · 사람이 만든 그룹 · 복원 탭 · 재해 복구 · 복원 검증 기록으로 데모 화면에 남았다(Chromium 판독).
 *
 * 규칙(작업 목록과 같은 원칙 — 데모 판본은 데모 것만 + 뺀 수):
 *   · 데모 Director = 데모 모드(service.isDemoActive — mock ∧ 사람 Director 0개)일 때 effectiveSettings 가 만든 **메모리** Director(mock/demo/bareos.js demoSettings).
 *     사람이 Director 를 하나라도 등록하면 effectiveSettings 는 실제 설정이고 그 안의 Director 는 모두 사람 것이다 — 그래서 데모 계정에 보이는 Director 는 0개다.
 *     id 모양(dir_demo_)으로 가르지 않는다: 설정 파일 복원 · 손편집으로 같은 모양의 id 가 실제 설정에 들어와도 그것은 사람이 둔 Director 다.
 *   · 그룹 · 재해 복구 회차 · 복원 검증 회차는 **보이는 Director 의 것만**(ownerDirectorId — 저장된 id 만). 지운 Director 의 기록 · Director 를 모르는 옛 기록은 뺀다
 *     (G7 후속 N-3: 옛 기록을 '지금의 매핑' 으로 판정하면 매핑을 바꾼 뒤 다른 Director 의 기록이 데모 Director 것으로 보인다 — 모르면 뺀다).
 *   · 사람 Director 를 가린 판본의 안내 문구는 DEMO_DIRECTOR_HIDDEN_TEXT 하나(G7 후속 S-2 — '설정에 없습니다 · 매핑하세요 · 먼저 묶으세요' 같은 설정 안내는
 *     사실이 아니다: 설정에는 Director 가 있고 데모 계정에만 보이지 않는다). 이 안내 문구는 매핑된 vCenter 와 아닌 vCenter 에 같은 글자라 **문구로는** 매핑 여부가 드러나지 않는다
 *     (화면 반증 3회차 N3-4 정정 — 예전 줄은 '매핑 여부도 드러나지 않는다' 로 넓게 읽혔다: 같은 데모 계정이 toolsPerm 현황 화면 bareos-summary · bareos-detail 판본에서
 *     vCenter 별 사람 Director 를 받는다 — routes/api/bareosBackup.js · docs/rules/demo.md 의 S-B 정정 범위).
 *   · 백업 대상 원장 행은 기존 판정 그대로(routes/api/bareosBackup.js bareosJobShownTo — demo:true).
 *   · 다른 역할(operator · 관리자 · 범위 계정)은 이 모듈을 타지 않는다 — 호출부(bareosSettingsFor)가 isDemoGuest 로 가른다.
 * 순수 함수만 둔다(설정 · 원장을 읽지 않는다 — 호출부가 넘긴다).
 */

const arr = (v) => (Array.isArray(v) ? v : []);

/**
 * 데모 계정에 쓰는 설정 — 데모 모드면 그대로, 아니면 Director · 법인 매핑을 비운다(공통 기본값은 남긴다 — Director 정보가 아니다).
 * demoActive 는 불리언 true 일 때만 데모 모드로 본다(그 밖은 사람 설정 — 닫힌 쪽).
 * @returns {{ settings: object, omitted: { directors: number, sites: number } }}
 */
export function demoDirectorSettings(settings, demoActive) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const directors = arr(s.directors);
  const sites = arr(s.sites);
  if (demoActive === true) return { settings: { ...s, directors, sites }, omitted: { directors: 0, sites: 0 } };
  return { settings: { ...s, directors: [], sites: [] }, omitted: { directors: directors.length, sites: sites.length } };
}

/**
 * 사람 Director 를 가린 데모 판본의 안내(등록 후보 사유 · 재해 복구 점검 칸 · 그룹 트리 VM 사유) — 백틱 · 대문자 변환 없음(BoldText 규약).
 * 웹 화면의 뺀 수 안내(web/src/views/demoOmitText.js demoOmitNote — '데모 계정에는 사람이 등록한 … 표시하지 않습니다')와 같은 꼴.
 */
export const DEMO_DIRECTOR_HIDDEN_TEXT = '데모 계정에는 사람이 등록한 Director 를 표시하지 않습니다 — 데모 계정은 데모 Director 만 봅니다';

/**
 * 그룹 · 재해 복구 회차 · 복원 검증 회차의 Director — 저장된 directorId(글자만). 없으면(옛 기록) ''(모른다 → 데모 판본에서 뺀다).
 * G7 후속 N-3: 지금의 vCenter 매핑으로 거슬러 판정하지 않는다(매핑을 바꾸면 다른 Director 의 기록이 된다). settings 인자는 호출부 호환용으로 받기만 한다.
 */
export function ownerDirectorId(x, _settings) {
  return typeof x?.directorId === 'string' ? x.directorId : '';
}

/** 설정의 Director id 집합. */
export const directorIdSet = (settings) => new Set(arr(settings?.directors).map((d) => d?.id).filter((id) => typeof id === 'string' && id));

/**
 * views/installerVersionText.js — 엣지 배포(에이전트 추가 · 현황 · 대량 배포)의 설치 패키지 판 경고(순수). 보안 잔여 11-27 G4 후속(반증 2회차 [12]).
 *
 * 입력은 GET /admin/agent-deploy/installer(server/src/agent/deploy.js installerInfo): { available, name, sizeBytes, version, centralVersion, versionRelation }.
 *   versionRelation: older | same | newer | unknown. 구버전 서버는 판 칸이 없다 → 경고 없음(판정하지 않는다).
 *
 * 왜: 설치 패키지는 자동 업그레이드가 받아 두지 않는다(앱 번들만) — 예전에 받은 옛 설치 패키지로 엣지를 다시 깔면 옛 앱 + 그 판의 Node(보안 하한 미만)로
 *   내려간다. 서버는 중앙보다 낮은 판을 SSH 전에 거절하고(요청의 allowOlderInstaller 가 정확히 true 일 때만 통과), 화면은 그 전에 알리고 허용 칸을 둔다.
 * ⚠ 문구에 백틱 · 강조 기호 금지(화면 문구 규약) — 값 인용은 ‘ ’(작은 따옴표 꼴의 U+2018 · U+2019). 허용 칸 이름은 서버 거절 사유가 가리키는 이름과 같아야 한다(시험이 대조).
 */

import { unreadableDetail } from '../api.js';   // 반증 5회차 nit(N3): '못 읽음' 503 판정은 api.js httpFail 과 하나

/** 허용 칸 이름 — 서버 거절 사유(agent/deploy.js installerOlderReason)가 이 이름을 가리킨다. */
export const ALLOW_OLDER_LABEL = '낮은 판 설치 패키지 허용';

const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 40) : '');
const q = (v) => `‘${v}’`;
const usable = (i) => !!i && typeof i === 'object' && i.available === true;

/**
 * @param {object|null|undefined} installer installerInfo 응답
 * @returns {null | { kind:'older'|'unknown', canAllow:boolean, text:string }}
 */
export function installerVersionNote(installer) {
  if (!usable(installer)) return null;
  const rel = installer.versionRelation;
  const v = str(installer.version);
  const c = str(installer.centralVersion);
  if (rel === 'older' && v && c) {
    return {
      kind: 'older', canAllow: true,
      text: `자동으로 고른 설치 패키지의 판(${q(v)})이 중앙 판(${q(c)})보다 낮습니다 — 이대로 배포하면 엣지가 옛 앱과 그 판에 든 Node 런타임으로 설치되므로 서버가 배포를 거절합니다`
        + '(자동 업그레이드는 앱만 올리고 Node 런타임은 바꾸지 않습니다). 먼저 에이전트 설치 패키지 자동 다운로드 탭에서 중앙 판 이상의 설치 패키지를 받으세요. '
        + `일부러 낮은 판으로 설치하려면 ${q(ALLOW_OLDER_LABEL)} 을 켜세요.`,
    };
  }
  if (rel === 'older' || rel === 'unknown') {
    if (!v) {
      return {
        kind: 'unknown', canAllow: false,
        text: `설치 패키지 이름에서 판을 읽지 못해 중앙 판과 비교하지 못했습니다 — 이름이 ${q('vmware-portal-offline-<판>-el9-x64.tar.gz')} 꼴인지 확인하세요(서명 확인도 이 이름으로 manifest 를 찾습니다).`,
      };
    }
    return { kind: 'unknown', canAllow: false, text: '중앙 포탈의 판을 읽지 못해 설치 패키지 판과 비교하지 못했습니다.' };
  }
  return null;
}

/** 설치 패키지 줄 뒤의 판 꼬리표(' · 판 3.70.0 · 중앙 3.80.0') — 판이 없으면 빈 글자. */
export function installerVersionLabel(installer) {
  if (!usable(installer)) return '';
  const v = str(installer.version);
  const c = str(installer.centralVersion);
  if (!v) return '';
  return ` · 판 ${v}${c ? ` · 중앙 ${c}` : ''}`;
}

/**
 * 설치 패키지로 쓸 수 있는 파일의 조건 — 서버 agent/deploy.js INSTALLER_RULE_TEXT 와 **같은 글자**(서버 시험 secResidual1127InstallerPick 이 대조).
 * 반증 5회차 nit(N4): '허용 폴더' 가 어디인지 밝힌다.
 */
export const INSTALLER_RULE_TEXT = '허용 폴더는 download/ · 에이전트 설치 패키지 자동 다운로드 탭의 저장 경로 · 환경변수 PACKAGE_DIR(없으면 설정 폴더의 packages/) 세 곳이고, 그 안의 일반 파일이며 이름이 vmware-portal-offline-<판>-el9(또는 cent9)-x64.tar.gz 꼴이어야 합니다 — 심볼릭 링크는 링크 이름과 실파일이 모두 이 조건이어야 하며, 자동 선택은 각 폴더 맨 위의 이름만 보므로 하위 폴더의 파일은 지정 경로(또는 맨 위의 링크)로 씁니다';

/**
 * 배포 요청(단건 · 저장된 대상 · 전체)이 실패 응답으로 끝났을 때의 화면 결과. api.js postJson 은 400 을 던지고(409 만 돌려준다) 응답 본문을
 * HttpError.body 에 둔다 — 같은 관례: UserAdmin otpFail · bareosInstallText isSshAuthFail(e.body.code).
 * 반증 3회차 must(재현): 예전 catch 는 e.message 만 남겨, 서버가 400 으로 돌려준 거절 코드(installer-older) · 판 · 지정 경로 표지가 사라졌고
 *   허용 칸이 끝내 열리지 않았다(서버 사유는 그 칸을 켜라고 안내했다). 같은 이유로 실패한 배포의 실행 로그 · glibc 도 화면에 오지 않았다.
 *   본문은 이 포탈 서버의 배포 응답이고 성공(200) 때와 같은 칸이라 그대로 펼친다. ok 는 늘 false, 사유는 본문 사유 > 오류 메시지.
 */
export function deployFailResult(e) {
  const b = e && e.body && typeof e.body === 'object' && !Array.isArray(e.body) ? e.body : null;
  // 반증 4회차 nit(6): '파일을 못 읽음' 503 은 reason 이 영문 코드(registryUnreadable 등)이고 한국어 조치는 detail 이다 — api.js httpFail 과 같은
  //   판정 하나(unreadableDetail — 반증 5회차 nit N3: 정규식 사본을 두지 않는다)로 그때는 detail 을 쓴다.
  const reason = unreadableDetail(b) || (b && typeof b.reason === 'string' && b.reason) || (e && typeof e.message === 'string' && e.message) || '배포 요청이 실패했습니다.';
  return { ...(b || {}), ok: false, reason };
}

/**
 * 허용 칸을 보일지: 자동 선택이 낮은 판이거나, 직전 배포(단건 · 전체 · 대량 행)가 낮은 판으로 거절됐을 때 — 대상의 옛 지정 경로 · 대량 배포의 행별 경로는
 * 자동 선택과 다를 수 있다(서버만 안다).
 */
export function allowOlderVisible(installer, lastResult) {
  if (installerVersionNote(installer)?.canAllow) return true;
  const r = lastResult && typeof lastResult === 'object' ? lastResult : null;
  if (!r) return false;
  if (r.code === 'installer-older') return true;
  const rows = [...(Array.isArray(r.results) ? r.results : []), ...(Array.isArray(r.items) ? r.items : [])];
  return rows.some((x) => x && x.code === 'installer-older');
}

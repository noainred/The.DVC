/**
 * bmusage/onboard/importAnalyze.js — 서버 등록 행 판정(순수 · 7b단계 · 설계 PROFILES §18 '검증 — 적용 전 전부 표시').
 *
 * 판정(행마다 하나): new(신규) · update(갱신) · unchanged(변화 없음) · reject(거부) — 경고(warnings)는 신규 · 갱신에 붙고 적용은 된다.
 * 검증 규칙은 **저장 규칙 그대로**(복제 금지): OS = `bmstor/registry.js bmServerInputIssue`(주소 형식 · SSRF · 계정 글자 · 마운트 sanitizeMounts) ·
 * iDRAC = `idrac/registry.js idracInputIssue`(normalize — SSRF 포함) · 용도/역할 = 프로파일 · 튜닝 카탈로그 목록. 호출부가 주입한다.
 *
 * 보안(§19):
 *  · 비밀 원문 · 키 내용이 있는 행은 거부(비밀 칸 이름 · 칸 내용 판정 `keyParse.cellLooksSecret`). **자격 칸(os_cred · idrac_cred · os_key)의 값은
 *    판정 결과에 되싣지 않는다**(잘못 넣은 비밀번호가 결과 CSV · 화면으로 다시 나가지 않게) — 맞은 공통 계정 · 키 이름만 싣는다.
 *  · 범위 계정: 법인이 조회 범위 밖이면 '없는 법인' 과 같은 문구(corp-not-found — 404 꼴, 존재 은닉) · 조회는 되는데 쓰기 밖이면 corp-forbidden(403 꼴).
 *    바꾸려는 기존 항목의 법인이 쓰기 범위 밖이거나 귀속이 없으면(예전 항목) 그 행 거부.
 *  · 수집 경로: 엣지 노드에서는 자기 법인 · edge/auto 만(central 행 거부) · 중앙에서 edge 는 그 법인 엣지가 있어야 · auto 는 그 법인 엣지가
 *    **지금 접속 중일 때만** edge, 엣지가 없으면 central, **엣지가 있는데 접속을 모르거나 끊겼으면 판정 보류(거부)** — 엣지가 사라졌다고 central 로 정하지 않는다.
 *  · 못 읽은 값(XLSX 수식 결과 없음 · 오류 값 · 병합)은 빈 값으로 보지 않고 그 행을 거부한다.
 */
import crypto from 'node:crypto';
import { cellLooksSecret } from './keyParse.js';
import { NAME_RE } from './keyStore.js';
import { addrKey, bindDecision, bindOfWrite, entryTokens } from './bindRule.js';
import { keyWriteIssue, featureLabels, accountCorpOk } from './placement.js';

const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();
const INDIVIDUAL = new Set(['개별', 'individual']);
const VIA = ['edge', 'central', 'auto'];
const CLASSES = ['baremetal', 'virtualization', 'exclude'];
const TRUE = ['true', '1', 'y', 'yes', 'on', '켬', '사용', 'o'];
const FALSE = ['false', '0', 'n', 'no', 'off', '끔', '미사용', 'x', '비활성'];
/** 비밀 판정에서 빼는 칸(주소 · 포트 · 열거 값) — 오탐이 생기지 않는 칸. 나머지 칸은 전부 본다. */
const SECRET_SCAN_SKIP = new Set(['os_port', 'enabled', 'collect_via', 'class']);

/** 한 대의 iDRAC 비밀번호를 사람이 넣는 자리 — 화면의 이름 그대로(설정 메뉴 key-vault · keyvault/TargetPanel.jsx 의 단추). 등록부를 한 대씩 고치는 화면은 없다. 엣지가 등록한 장비는 그 엣지 포탈의 같은 자리에서만 된다. */
const OWN_PLACE = '설정 › 보안 › 키볼트에서 이 장비의 ‘전용 계정 넣기’ 로'; const EDGE_PLACE = `그 엣지 포탈의 ${OWN_PLACE}`;
/** 한 대의 OS 비밀번호 · 계정을 넣는 자리(같은 화면). 평문으로 저장하는 포탈의 자리는 아래 WARN_PLAIN. */
const OS_PLACE = '설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로';

export const ROW_CODE = Object.freeze({
  'secret-col': '비밀 칸에 값이 있습니다 — 파일에 비밀을 넣지 않습니다(공통 계정 · SSH 키 화면에서 한 번만 입력).',
  'secret-cell': '비밀 원문 · 키 내용으로 보이는 값이 있습니다 — 그 칸은 이름만 적습니다.',
  merged: '병합 셀이 걸친 행입니다 — 어느 행의 값인지 모호해 받지 않습니다(병합을 풀고 값마다 적으세요).',
  'no-result': '수식의 계산 결과가 저장돼 있지 않은 칸이 있습니다 — 엑셀에서 열어 저장하거나 값으로 붙여 넣으세요.',
  'cell-error': '오류 값(#N/A 등) 칸이 있습니다.',
  'too-long': '칸 글자 수가 너무 깁니다(1,024자).',
  'no-name': 'name 이 비어 있습니다.',
  'no-corp': 'corp 가 비어 있습니다(모르면 ‘미귀속’).',
  'corp-not-found': '법인을 찾을 수 없습니다.',
  'corp-forbidden': '이 법인에 쓰기 권한이 없습니다(조회 전용).',
  'unassigned-scoped': '법인을 찾을 수 없습니다.',
  'no-path': 'idrac_host 와 os_host 가 모두 비어 있습니다.',
  'bad-via': 'collect_via 는 edge · central · auto 중 하나입니다.',
  'via-central-on-edge': '엣지 포탈에서는 central 행을 받지 않습니다 — 중앙 포탈에서 등록하세요.',
  'corp-not-edge': '이 엣지가 수집하는 법인이 아닙니다.',
  'no-edge': '이 법인의 엣지를 찾을 수 없습니다 — central 로 등록하거나 엣지를 먼저 연결하세요.',
  'auto-unknown': 'auto 판정 보류 — 이 법인의 엣지가 지금 접속 중인지 모릅니다(끊겼거나 중앙 재시작 직후). edge 또는 central 을 직접 적으세요.',
  'idrac-cred-missing': 'iDRAC 공통 계정을 찾을 수 없습니다(값은 표시하지 않습니다).',
  'idrac-cred-required': '새 iDRAC 등록에는 idrac_cred(iDRAC 공통 계정 이름)가 필요합니다 — 이 장비만의 계정이면 설정 › 인프라 등록 › iDRAC 서버 등록에서 이 주소를 그 계정과 함께 스캔 대역으로 추가해 등록하세요.',
  // 엣지는 새 항목에 계정 이름이 있어야 받는다 — 중앙에서만 ‘그대로 둡니다’ 로 지나가면 중앙 항목은 지워지고 엣지는 거부해 그 서버가 어디에도 남지 않았다(재현)
  'edge-idrac-cred': 'idrac_cred 에 공통 계정 이름이 없어 엣지가 이 iDRAC 의 등록을 거부합니다 — 그대로 옮기면 중앙 항목만 지워지고 이 서버를 아무 데서도 수집하지 않습니다. 엣지에 있는 iDRAC 공통 계정의 이름을 idrac_cred 에 적거나, 중앙에 그대로 두려면 collect_via 에 central 을 적으세요.',
  'edge-os-cred': 'os_cred 에 계정이 없어 엣지가 이 서버의 등록을 거부합니다 — 그대로 옮기면 중앙 항목만 지워지고 이 서버를 아무 데서도 수집하지 않습니다. 엣지에 있는 OS 공통 계정의 이름이나 ‘개별:계정명’ 을 os_cred 에 적거나, 중앙에 그대로 두려면 collect_via 에 central 을 적으세요.',
  'bind-owner-only': '공통 계정 · SSH 키를 새 주소에 묶는(또는 바꾸는) 행은 설정 소유자(전체 범위) + 본인 OTP 로만 적용합니다 — 개별 계정(개별:계정명)으로 올리거나 소유자에게 맡기세요.',
  'class-full-scope': 'class(통합 서버 인벤토리 분류)는 전 법인 설정이라 전체 범위 계정만 바꿀 수 있습니다.',
  'purpose-forbidden': '이 service_tag 가 가리키는 서버의 법인에 쓰기 권한이 없어 용도 · 역할을 바꿀 수 없습니다(조회 전용).',
  'edge-to-central': '엣지 배포 목록에 있는 서버입니다 — 엣지 → 중앙 이동은 배포 목록에서 먼저 뺀 뒤(엣지가 반영한 뒤) central 로 다시 올리세요(두 곳이 같은 서버를 여는 구간을 만들지 않게).',
  'bad-mounts': '마운트 경로가 올바르지 않습니다.',
  'os-cred-missing': 'OS 공통 계정을 찾을 수 없습니다(값은 표시하지 않습니다).',
  'cred-other-corp': '다른 법인의 공통 계정입니다.',
  'os-cred-empty': 'os_cred 가 비어 있습니다(공통 계정 이름 또는 ‘개별:계정명’).',
  'key-missing': 'SSH 키 이름이 키 저장소에 없습니다(값은 표시하지 않습니다).',
  'key-retired': '회전으로 퇴역한 SSH 키입니다 — 새 키 이름을 적으세요.',
  // 4회차 점검 D1: 접속 때 판정(refs.resolveOsAuth → key-folder)과 같은 함수로 쓰기 전에 거절한다 — 적용하면 수집이 매 주기 접속하지 않는다.
  'key-folder': 'SSH 키(직접 고른 키 또는 공통 계정의 기본 키)가 다른 법인 · 다른 서버의 폴더에 있어 이 서버에는 쓸 수 없습니다 — 이 서버 법인(또는 이 서버)의 폴더에 있는 키를 고르세요(설정 › 보안 › 서버 접속(SSH · Windows)).',
  'password-no-secret': 'os_key 가 password 인데 공통 계정에 비밀번호가 없습니다.',
  'dup-name': '같은 name 이 파일 안에 이미 있습니다.',
  'dup-tag': '같은 service_tag 가 파일 안에 이미 있습니다.',
  'dup-idrac': '같은 idrac_host 가 파일 안에 이미 있습니다.',
  'dup-os': '같은 os_host:os_port 가 파일 안에 이미 있습니다.',
  'existing-conflict': '기존 등록과 엇갈립니다(이름 · 서비스 태그 · 주소가 서로 다른 서버를 가리킵니다).',
  'existing-taken': '이 행이 가리키는 기존 등록을 이 파일의 다른 행이 쓰는데 그 행이 거부됐습니다 — 그 행을 먼저 고치세요. 이 행만 적용하면 같은 이름이나 주소의 등록이 둘이 됩니다.',
  'existing-forbidden': '바꾸려는 기존 항목의 법인에 쓰기 권한이 없습니다.',
  'existing-unassigned': '법인 귀속이 없는 기존 항목은 전체 범위 계정만 바꿀 수 있습니다.',
  'bad-class': 'class 는 baremetal · virtualization · exclude 중 하나입니다(비우면 자동).',
  'bad-purpose': 'purposes 에 모르는 기능이 있습니다.',
  'bad-role': 'role 은 정해진 역할 중 하나입니다.',
  'bad-enabled': 'enabled 는 true/false(켬/끔)입니다.',
  'bad-note': 'note 는 500자까지입니다.',
  'bad-switch': 'switch_port 는 ‘NIC=스위치:포트’ 를 ; 로 구분합니다.',
});

/** 행 경고 문구. */
export const WARN = Object.freeze({
  'via-default': 'collect_via 가 비어 auto 로 봅니다.',
  'unassigned': '미귀속 — 법인 귀속이 없어 기본 수집에서 빠집니다.',
  'mounts-default': 'mounts 가 비어 / 만 측정합니다.',
  'idrac-no-cred': 'iDRAC 계정이 없습니다 — 등록 뒤 개별 입력해야 iDRAC 경로가 열립니다.',
  'os-no-auth': 'OS 인증 수단이 없습니다 — 키를 고르거나 비밀번호를 입력해야 수집됩니다.',
  'os-password-later': '비밀번호 인증 — 비밀번호는 서버 설정에서 입력합니다(파일에 넣지 않음).',
  'os-port-default': 'os_port 가 비어 22 로 봅니다 — 등록된 포트가 바뀝니다. 그대로 두려면 os_port 에 지금 포트를 적으세요.',
  'address-moved': '주소가 바뀌어 저장된 비밀번호 · 키 참조를 잇지 않습니다(이 행이 고른 키 · 계정만 씁니다).',
  'via-moved': '수집 경로가 바뀝니다 — 이력은 합치지 않고 바뀐 시각을 남깁니다.',
  'purpose-no-tag': 'service_tag 가 없어 class · purposes · role 은 적용하지 않습니다(수집 뒤 상세 화면에서).',
  'switch-later': 'switch_port 는 형식만 확인했습니다 — 포트 매핑은 수집 뒤 서버 상세에서 합니다.',
  'rtt-high': '중앙 직접 수집인데 이 법인 RTT 가 800ms 이상입니다 — 엣지 수집을 권합니다.',
  'rtt-unknown': '이 법인 RTT 를 모릅니다(핑 값 없음).',
  'edge-deploy': '엣지 배포 목록으로 갑니다 — 엣지가 다음 인출에서 자기 키 · 공통 계정 이름으로 등록합니다.',
  'os-only-untracked': '이 노드 함대(iDRAC · vCenter)에 없는 서버입니다 — OS 계정 등록부에는 들어가지만 리눅스 성능 수집 대상이 아닙니다(디스크 용량만 수집).',
  'purpose-common-tag': '이 service_tag 는 공통 값이라(같은 태그의 서버가 여럿 · 둘 이상 법인 · 화이트박스 기본값) 어느 서버 것인지 정할 수 없어 용도 · 역할은 적용하지 않습니다(수집 뒤 서버 상세 화면에서 서버마다 지정).',
  'purpose-unresolved': '이 service_tag 가 지금 수집 대상 서버로 해석되지 않아 용도 · 역할은 적용하지 않습니다(수집 뒤 서버 상세에서).',
  'rtt-stale': '이 법인 RTT 값이 오래됐습니다(핑 값이 30분보다 오래됨) — 지금 RTT 를 모릅니다.',
  'needs-owner': '공통 계정 · SSH 키를 이 주소에 묶습니다 — 적용 때 본인 OTP 를 묻습니다(설정 소유자).',
  'edge-names': '공통 계정 · 키 이름은 엣지가 자기 저장소에서 찾습니다(중앙은 이름 꼴만 확인 — 키는 법인 밖으로 나가지 않음).',
  'idrac-cred-kept': 'idrac_cred 가 비어 기존 iDRAC 계정을 그대로 둡니다.',
  // 접속처가 바뀌면 저장된 비밀번호를 잇지 않는다(등록부의 규칙) — 그런데도 위 문구만 냈다(재현: 주소만 고친 행의 비밀번호가 말없이 지워지고 수집이 멈췄다)
  'idrac-cred-dropped': `iDRAC 주소가 바뀌어 저장된 비밀번호를 지웁니다 — 공통 계정을 적거나, 적용한 뒤 ${OWN_PLACE} 다시 넣을 때까지 이 장비를 수집하지 못합니다.`,
  'idrac-id-renamed': '이 이름으로 등록했던 iDRAC 항목이 다른 이름으로 있습니다 — 같은 장비의 주소를 옮긴 것이면 그 항목의 이름으로 올리세요. 그대로 적용하면 새 항목을 만들고 옛 항목은 옛 주소로 계속 수집합니다.',
  // 근거가 더 센 행에 기존 등록을 내준 행(아래 settle) — ‘신규’ 로만 보여, 옮긴 서버의 비밀번호가 옛 주소를 받은 새 서버로 가는데 아무 말이 없었다(재현). 뒤에 무엇을 할지와 행 번호를 붙인다
  'existing-yielded': '이 이름이나 주소의 기존 등록을 이 파일의 다른 행이 이어받습니다 — 이 행은 그 등록과 별개의 새 등록이 되고, 저장된 계정과 비밀번호는 이 행으로 오지 않습니다.',
  'idrac-rotated-user': '이 iDRAC 의 비밀번호는 비밀번호 일괄 변경으로 바꾼 값인데 고른 공통 계정의 계정 이름이 다릅니다 — 저장된 계정과 비밀번호를 그 공통 계정의 것으로 바꿉니다. 장비에 그 계정이 없거나 비밀번호가 다르면 접속이 거부됩니다. 지금 계정을 계속 쓰려면 idrac_cred 를 비우세요.',
  'idrac-rotated-kept': `이 iDRAC 의 비밀번호는 비밀번호 일괄 변경으로 바꾼 값입니다 — 공통 계정의 비밀번호로 덮지 않고 그대로 둡니다. 다른 값으로 바꾸려면 ${OWN_PLACE} 넣으세요.`,
  'idrac-rotated-edge': `이 iDRAC 의 비밀번호는 비밀번호 일괄 변경으로 바꾼 값인데 엣지에는 그 값이 없습니다 — 엣지의 공통 계정으로 접속하면 거부됩니다. 옮긴 뒤 ${EDGE_PLACE} 그 비밀번호를 넣으세요.`,
  // 주소가 바뀐 행은 접속 정보를 새로 정한 것이라 덮는다(새 주소로 비밀번호를 잇지 않는다) — 같은 장비의 주소만 옮긴 것이면 그 비밀번호를 잃으므로 말한다
  'idrac-rotated-moved': `이 iDRAC 의 비밀번호는 비밀번호 일괄 변경으로 바꾼 값입니다 — 주소가 바뀌어 공통 계정의 값으로 바꿉니다. 같은 장비의 주소만 옮긴 것이면 적용한 뒤 ${OWN_PLACE} 그 비밀번호를 넣으세요.`,
  'idrac-rotated-moved-edge': `이 iDRAC 의 비밀번호는 비밀번호 일괄 변경으로 바꾼 값인데 엣지에는 그 값이 없고 중앙의 값은 지웁니다(주소도 바뀝니다). 같은 장비의 주소만 옮긴 것이면 엣지의 공통 계정으로는 거부될 수 있습니다 — 옮긴 뒤 ${EDGE_PLACE} 그 비밀번호를 넣으세요.`,
  // 엣지 배포 행 — 그 값은 엣지의 등록부에 있고 중앙은 모른다. 근거는 중앙 원장의 바꾼 기록(edgeRotated.js)
  'idrac-edge-rotated-moved': `옛 주소의 iDRAC 비밀번호를 비밀번호 일괄 변경으로 바꾼 기록이 있습니다 — 주소가 바뀌어, 엣지에 저장된 그 비밀번호를 엣지가 공통 계정의 값으로 바꿉니다. 같은 장비의 주소만 옮긴 것이면 엣지가 반영한 뒤 ${EDGE_PLACE} 그 비밀번호를 넣으세요.`,
  'idrac-edge-rotated-unknown': '일괄 변경 원장을 읽지 못해, 이 iDRAC 의 비밀번호를 일괄 변경으로 바꾼 적이 있는지 모릅니다. 바꾼 장비면 엣지에 저장된 그 비밀번호를 엣지가 공통 계정의 값으로 바꿉니다(주소가 바뀌는 행입니다).',
  // 이 서버만의 비밀번호(공통 계정으로 붙는 서버의 등록부 splits 줄) — iDRAC 의 idrac-rotated-* 와 같은 자리
  'os-split-moved': '이 서버만의 비밀번호를 지웁니다(주소 · 포트가 바뀝니다) — 새 비밀번호를 넣거나 공통 비밀번호로 되돌릴 때까지 수집하지 않습니다.',
  'os-split-edge': '이 서버는 이 서버만의 비밀번호로 접속합니다 — 엣지로 옮기면 중앙에서는 그 값을 지우고 엣지에는 그 값이 없습니다. 엣지의 공통 계정 비밀번호로 접속하면 거부됩니다. 옮긴 뒤 엣지에서 이 서버의 비밀번호를 넣거나 엣지 회차로 다시 바꾸세요. 이 행은 따로 확인해야 적용합니다.',
  'os-split-other': '이 서버에는 이 서버만의 비밀번호가 있습니다 — 고른 공통 계정의 비밀번호로는 붙지 못할 수 있습니다. 그 비밀번호는 다른 공통 계정에 묶여 있어 고른 계정으로는 쓰이지 않습니다. 서버의 비밀번호를 고른 계정의 것으로 이미 맞춘 것이 아니면 os_cred 를 원래 공통 계정으로 두세요.',
  // 자기 비밀번호로 붙던 서버를 일괄 변경으로 바꾼 뒤 공통 계정으로 다시 묶는 행 — 처음 등록할 때의 파일을 그대로 다시 올리면 난수를 가진 서버에 공통 비밀번호가 나가 거부되는데 아무 말이 없었다(재현)
  'os-rotated-shared': '이 서버의 비밀번호는 비밀번호 일괄 변경으로 바꾼 이 서버만의 값입니다 — 적용하면 그 값이 아니라 고른 공통 계정의 계정과 비밀번호로 접속합니다. 서버의 비밀번호가 그것과 다르면 거부됩니다. 지금 접속 방식을 그대로 두려면 os_cred 를 비우세요. 이 행은 따로 확인해야 적용합니다.',
  'os-rotated-unknown': '키볼트를 읽지 못해, 이 서버의 비밀번호를 비밀번호 일괄 변경으로 바꾼 적이 있는지 모릅니다 — 적용하면 저장된 이 서버만의 비밀번호가 아니라 고른 공통 계정의 계정과 비밀번호로 접속합니다. 바꾼 서버면 거부될 수 있습니다. 지금 접속 방식을 그대로 두려면 os_cred 를 비우세요. 이 행은 따로 확인해야 적용합니다.',
  'os-rotated-dropped': '저장된 이 서버만의 비밀번호를 지웁니다(주소 · 포트나 계정 이름이 바뀝니다) — 같은 서버의 주소만 옮긴 것이면 os_cred 를 비워 적용한 뒤 설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로 그 비밀번호를 넣으세요.',
  'edge-same-address': '엣지 배포 목록에 같은 주소가 다른 이름으로 있습니다 — 이름을 바꾸는 것이면 적용한 뒤 배포 목록에서 옛 이름을 빼세요(둘 다 두면 엣지는 먼저 있던 행만 적용하고, 옛 이름을 먼저 빼면 엣지가 그 서버와 저장된 비밀번호를 지웁니다).',
  'edge-same-address-central': '엣지 배포 목록에 같은 주소가 다른 이름으로 있습니다 — 그대로 적용하면 중앙과 엣지가 같은 서버를 함께 엽니다. 엣지에서 중앙으로 옮기는 것이면 배포 목록에서 먼저 뺀 뒤(엣지가 반영한 뒤) 다시 올리세요.',
  'os-cred-kept': 'os_cred 가 비어 기존 OS 계정을 그대로 둡니다.',
  // 접속처가 바뀌면 등록부가 저장된 비밀번호와, 행이 다시 고르지 않은 계정을 버린다(iDRAC 의 idrac-cred-dropped 와 같은 자리) — 그런데도 위 문구만 냈다(재현: 일괄 변경으로 바꾼 값이 확인 없이 지워졌다)
  'os-cred-dropped': `접속처(주소 · 포트 · 계정)가 바뀌어 저장된 비밀번호를 지웁니다 — 공통 계정이나 키를 적거나, 적용한 뒤 ${OS_PLACE} 다시 넣을 때까지 이 서버에 접속하지 못합니다.`,
  'os-cred-dropped-other': '접속처(주소 · 포트 · 계정)가 바뀌어 저장된 비밀번호를 지웁니다 — 적용한 뒤에는 이 서버에 정한 키나 공통 계정으로 접속합니다.',
  'os-cred-dropped-edge': '엣지로 옮기면 중앙에 저장된 이 서버의 비밀번호를 지우고, 엣지에는 그 값이 없습니다.',
  'os-ref-dropped': `접속처(주소 · 포트 · 계정)나 법인이 바뀌어 지금 쓰는 계정(공통 계정 · SSH 키 · 물려받은 계정)을 잇지 않습니다 — os_cred(공통 계정)나 os_key(SSH 키)에 적거나, 적용한 뒤 ${OS_PLACE} 계정을 넣을 때까지 이 서버에 접속하지 못합니다.`,
  // 엣지 배포 행 — 그 값은 엣지의 등록부에 있고 중앙은 모른다(근거는 iDRAC 의 idrac-edge-rotated-* 와 같은 중앙 원장). 엣지가 적용할 때는 확인할 사람이 없으므로 여기서 받는다
  'os-edge-rotated-moved': `배포 목록에 있는 이 서버의 주소에서 비밀번호를 비밀번호 일괄 변경으로 바꾼 기록이 있습니다(주소로 찾은 기록이라 그 주소를 전에 쓰던 다른 서버의 것일 수도 있습니다) — 접속처(주소 · 포트 · 계정)나 담당 엣지가 바뀌어, 엣지에 이 서버만의 비밀번호가 저장돼 있으면 잇지 않을 수 있습니다(주소 · 포트 · 로그인 이름이나 담당 엣지가 바뀌면 지웁니다). 같은 서버의 주소만 옮긴 것이면 엣지가 반영한 뒤 그 엣지 포탈의 ${OS_PLACE} 그 비밀번호를 넣으세요. 이 행은 따로 확인해야 적용합니다.`,
  'os-edge-rotated-unknown': '일괄 변경 원장을 읽지 못해, 이 서버의 비밀번호를 일괄 변경으로 바꾼 적이 있는지 모릅니다. 바꾼 서버면 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다(접속처나 담당 엣지가 바뀌는 행입니다). 이 행은 따로 확인해야 적용합니다.',
  // 4회차 점검 D1(메인 결정 — 기능 제한은 의도일 수 있어 거부가 아니라 경고): 연결 시험은 허용 기능을 보지 않아 통과한다.
  'key-feature': 'SSH 키의 ‘쓸 수 있는 기능’ 에 없는 수집은 이 키로 접속하지 않습니다(연결 시험은 이 제한을 보지 않아 통과합니다) — 의도한 제한이 아니면 설정 › 보안 › 서버 접속(SSH · Windows) › 키 폴더에서 기능을 넓히세요.',
});
/** 평문으로 저장하는 포탈(키볼트가 꺼짐)의 글 — 그 포탈에서는 키볼트의 전용 계정이 저장되지 않고, 서버 고치기 폼에 비밀번호 칸이 있다(BmStorageTool.jsx). */
const PLAIN_PLACE = '베어메탈 스토리지 화면에서 이 서버를 ‘수정’ 해';
const WARN_PLAIN = Object.fromEntries(['os-cred-dropped', 'os-ref-dropped'].map((k) => [k, WARN[k].replace(OS_PLACE, PLAIN_PLACE)]));
/** os-split-other 에 이어 붙이는 말 — 주소 · 포트도 바꾸는 행은 안내(‘원래 공통 계정으로 두세요’)만 따르면 붙지 못한다: 그 비밀번호가 함께 지워진다(6E 반증 R5 — 재현). */
const splitOtherMoved = (plain) => `주소나 포트도 바뀌는 행이라 그렇게 두어도 그 비밀번호는 지워집니다 — 적용한 뒤 ${plain ? PLAIN_PLACE : OS_PLACE} 그 비밀번호를 넣으세요.`;

const boolOf = (v) => { const s = lc(v); if (!s) return null; if (TRUE.includes(s)) return true; if (FALSE.includes(s)) return false; return undefined; };
const osPortOf = (c) => (t(c.os_port) ? Number(c.os_port) : 22);
const listOf = (v) => t(v).split(/[;,\n]/).map((x) => x.trim()).filter(Boolean);
/** 끝 '/' 들을 선형으로 뗀다(감사 L-10 — 앵커 끝 무제한 반복 정규식 금지). */
const trimSlashes = (x) => { let e = x.length; while (e > 0 && x.charCodeAt(e - 1) === 47) e -= 1; return x.slice(0, e); };
export const hostKeyOf = (h) => trimSlashes(lc(h).slice(0, 300).replace(/^[a-z][a-z0-9+.-]*:\/\//, '')).replace(/:\d+$/, '').replace(/^\[|\]$/g, '');

/**
 * @param {object[]} rows  parseOnboardFile 의 rows
 * @param {object} ctx
 * @param {{id:string,name:string,dc?:string}[]} ctx.corps  알려진 법인(vCenter)
 * @param {(vc:string)=>boolean} ctx.canView   조회 범위(전체 범위면 늘 true)
 * @param {(vc:string)=>boolean} ctx.canWrite  쓰기 범위
 * @param {boolean} ctx.fullScope  전체 범위 계정인가(미귀속 · 귀속 없는 기존 항목)
 * @param {boolean} ctx.isEdge   @param {string[]} [ctx.myCorps] 엣지 노드의 자기 법인
 * @param {(vc:string)=>({agent:string, online:(boolean|null)}|null)} ctx.edgeOf  중앙: 법인의 엣지(없으면 null)
 * @param {(vc:string)=>({rttMs:number|null}|null)} [ctx.rttOf]
 * @param {object[]} ctx.idracRegistry  iDRAC 등록부(비밀 없음 — 비밀번호가 있는가만 hasPassword)
 * @param {(e:object, want:object)=>boolean} [ctx.idracDropsPassword]  비밀번호를 주지 않고 이 접속처로 고치면 버려지는가(registry.dropsSavedPassword — 저장과 같은 함수) · {(e:object, host:string)=>boolean} [ctx.idracSameHost] 같은 접속처의 다른 표기인가
 * @param {(host:string)=>string} [ctx.idracEndpoint]  접속처 열쇠(registry.endpointKey) · {(row:{corp:string, idracHost:string})=>(true|false|null)} [ctx.edgeIdracRotated] 그 법인 · 주소의 iDRAC 을 일괄 변경으로 바꾼 기록(null = 원장을 못 읽음)
 * @param {(q:{vc:string, agent:string, host:string})=>boolean} [ctx.edgeHasIdrac]  그 엣지의 등록부에 이 접속처로 이미 있는 장비인가 · {(name:string)=>string} [ctx.createdIdrac] 엣지: 이 배포가 그 이름으로 만든 iDRAC 항목의 번호
 * @param {object[]} ctx.osRegistry     OS 등록부 원본
 * @param {object[]} [ctx.edgeRows]     중앙 엣지 배포 목록의 현재 행(경로 변경 판정)
 * @param {(server:object)=>boolean} [ctx.osSplitUsed]  그 서버의 접속이 이 서버만의 비밀번호를 쓰는가(refs.splitUse — refs 는 등록부를 import 하므로 받는다)
 * @param {(server:object, at:{host:string, port:number}|null)=>boolean} [ctx.osSplitDrops]  이 접속처로 고치면(null = 중앙에서 뺀다) 이 서버만의 비밀번호가 지워지는가(registry.bmSplitDrops — 저장과 같은 판정 · 못 푼 값도 지워지는 값이다)
 * @param {(server:object, accountId:string)=>boolean} [ctx.osSplitOther]  다른 공통 계정에 묶인 이 서버만의 비밀번호가 있고 로그인 이름이 이 계정과 같은가(refs.splitOfOther)
 * @param {(server:object)=>(''|'used'|'idle'|'unknown'|'idle-unknown')} [ctx.osOwnRotated]  이 서버만의 비밀번호가 일괄 변경으로 바꾼 값인가 — used 지금 그것으로 붙는다 · idle 다른 것(키 · 공통 계정)으로 붙는다 · unknown 그것으로 붙는데 키볼트를 읽지 못해 모른다 · idle-unknown 다른 것으로 붙고 모른다
 * @param {(server:object)=>boolean} [ctx.osInherits]  승인된 계층 지정의 계정을 물려받는가(registry.inheritActive) · {boolean} [ctx.osVault] false = 평문으로 저장하는 포탈 · {(row:{corp:string, osHost:string})=>(true|false|null)} [ctx.edgeOsRotated] 그 법인 · 주소의 OS 비밀번호를 일괄 변경으로 바꾼 기록(null = 원장을 못 읽음 · names(row) = 그 기록에 적힌 서버 이름 — edgeRotated.js)
 * @param {(server:object, accountId:string)=>boolean} [ctx.osSamePassword]  저장된 이 서버만의 비밀번호가 그 공통 계정의 비밀번호와 같은가(값은 넘기지 않는다)
 * @param {(kind:'os'|'idrac', name:string)=>object|null} ctx.accountByName
 * @param {(name:string)=>object|null} ctx.keyByName
 * @param {(body:object, had?:string|null)=>string|null} ctx.osIssue    bmServerInputIssue(had: 엣지로 가는 행이면 그 엣지에 배포한 주소 — idracIssue 의 셋째 인자도 같다)
 * @param {(body:object, existing:object|null)=>{issue:string|null, host:string}} ctx.idracIssue  idracInputIssue
 * @param {(m:any)=>{mounts:string[], errors:string[]}} ctx.sanitizeMounts
 * @param {string[]} ctx.knownApps  @param {string[]} ctx.knownRoles
 */
export function analyzeOnboardRows(rows = [], ctx = {}) {
  const corps = Array.isArray(ctx.corps) ? ctx.corps : [];
  const byCorpKey = new Map();
  for (const c of corps) {
    for (const k of [c.id, c.name]) { const x = lc(k); if (x && !byCorpKey.has(x)) byCorpKey.set(x, c.id); }
  }
  const dcCount = new Map();
  for (const c of corps) { const d = lc(c.dc); if (d) dcCount.set(d, [...(dcCount.get(d) || []), c.id]); }
  const resolveCorp = (v) => {
    const k = lc(v);
    if (!k) return null;
    if (byCorpKey.has(k)) return byCorpKey.get(k);
    const dc = dcCount.get(k);
    return dc && dc.length === 1 ? dc[0] : null;
  };
  const canView = typeof ctx.canView === 'function' ? ctx.canView : () => true;
  const canWrite = typeof ctx.canWrite === 'function' ? ctx.canWrite : () => true;
  const idr = Array.isArray(ctx.idracRegistry) ? ctx.idracRegistry : [];
  const osr = Array.isArray(ctx.osRegistry) ? ctx.osRegistry : [];
  const idrByTag = new Map(); const idrByHost = new Map(); const idrByName = new Map();
  for (const e of idr) {
    if (t(e.serviceTag)) idrByTag.set(lc(e.serviceTag), e);
    if (t(e.host)) idrByHost.set(hostKeyOf(e.host), e);
    if (t(e.name)) idrByName.set(lc(e.name), e);
  }
  const osByHost = new Map(); const osByName = new Map();
  for (const e of osr) {
    if (t(e.host)) osByHost.set(`${hostKeyOf(e.host)}:${Number(e.port) || 22}`, e);
    if (t(e.name)) osByName.set(lc(e.name), e);
  }
  const edgeRowByName = new Map((Array.isArray(ctx.edgeRows) ? ctx.edgeRows : []).map((r) => [lc(r.name), r]));
  // 배포 목록을 **주소로도** 찾는다 — 이름으로만 찾으면 이름을 바꿔 올린 행이 ‘신규’ 가 되어 같은 서버가 두 이름으로 남는데 아무 말도 없었다(재현)
  const edgeByAddr = new Map(); const edgeAt = (k, r) => { if (!edgeByAddr.has(k)) edgeByAddr.set(k, []); edgeByAddr.get(k).push(r); };
  for (const r of edgeRowByName.values()) { if (t(r.osHost)) edgeAt(`os ${hostKeyOf(r.osHost)}:${Number(r.osPort) || 22}`, r); if (t(r.idracHost)) edgeAt(`idrac ${hostKeyOf(r.idracHost)}`, r); }
  const splitUsed = (s) => !!s && typeof ctx.osSplitUsed === 'function' && ctx.osSplitUsed(s) === true;
  const ownRotated = (s) => (s && typeof ctx.osOwnRotated === 'function' ? ctx.osOwnRotated(s) : '');
  const keyed = (s) => typeof ctx.effectiveKeyOf === 'function' && !!ctx.effectiveKeyOf(entryTokens(s));
  /**
   * ownRotated 가운데 그 서버의 지금 비밀번호일 수 있는 것만 — 나눈 줄이 있는 서버의 잠든 자기 비밀번호는 지금의 값이 아니다(지금의 값은 줄의 것).
   *   live: 사람이 공통 계정으로 돌린 서버의 잠든 값도 뺀다 — 계속 공통 계정으로 붙는 행에는 말하지 않는다. 키로 붙는 동안 잠든 값은 지금의 값이다
   */
  const changedOwn = (s, live = false) => { const own = ownRotated(s); return own.startsWith('idle') && (s.split || (live && !keyed(s))) ? '' : own; };
  const inherits = (s) => !!s && typeof ctx.osInherits === 'function' && ctx.osInherits(s) === true; const words = ctx.osVault === false ? { ...WARN, ...WARN_PLAIN } : WARN;
  const out = [];
  const summary = { total: rows.length, new: 0, update: 0, unchanged: 0, reject: 0, warn: 0, edge: 0, central: 0, needOwner: 0 };
  // 범위 계정이 볼 수 없는 기존 항목(조회 밖 법인 · 귀속 없음)은 **없는 것과 같은 꼴**로 판정한다(감사 L-1 · 반증 F18 — 존재 오라클 차단).
  //   대신 그 행은 적용 단계에서 막는다(plan.hidden). 전체 범위 계정은 늘 보인다.
  const hiddenEx = (vcOf) => !ctx.fullScope && (!vcOf || !canView(vcOf));
  const pendingByName = new Map((Array.isArray(ctx.edgePending) ? ctx.edgePending : []).map((r) => [lc(r.name), r]));
  const idrById = new Map(idr.map((e) => [t(e.id), e]));
  const nameOfAcc = typeof ctx.accountNameById === 'function' ? ctx.accountNameById : () => '';
  const nameOfKey = typeof ctx.keyNameById === 'function' ? ctx.keyNameById : () => '';
  const idrCopyName = typeof ctx.idracCopyName === 'function' ? ctx.idracCopyName : () => '';   // 그 iDRAC 항목에 비밀번호 사본을 둔 공통 계정 이름

  /* ①②③ 앞 훑기 — 행만 보고 정해지는 거부(못 읽은 칸 · 비밀 · 필수 · 법인 · 범위 · 파일 안 중복). 아래 본 판정과 ‘어느 행이 어느 항목을 쓰는가’ 가 같은 답을 쓴다. */
  const seen = { name: new Map(), tag: new Map(), idrac: new Map(), os: new Map() };
  const dupOf = (map, k, code, line) => { if (!k) return null; const prev = map.get(k); if (prev) return { code, extra: `(${prev}행)` }; map.set(k, line); return null; };
  const headOf = (row) => {
    const c = row.cells || {}; const f = row.flags || {};
    // ① 못 읽은 칸 · 비밀
    if (f.secretCols?.length) return { code: 'secret-col', extra: `(${f.secretCols.join(', ')})` };
    const secretCol = Object.keys(c).find((k) => !SECRET_SCAN_SKIP.has(k) && cellLooksSecret(c[k]));
    if (secretCol) return { code: 'secret-cell', extra: `(${secretCol})`, noName: secretCol === 'name' };
    if (f.merged) return { code: 'merged' };
    if (f.noResult?.length) return { code: 'no-result', extra: `(${f.noResult.join(', ')})` };
    if (f.cellError?.length) return { code: 'cell-error', extra: `(${f.cellError.join(', ')})` };
    if (f.tooLong?.length) return { code: 'too-long', extra: `(${f.tooLong.join(', ')})` };
    // ② 필수 · 법인 · 범위
    const name = t(c.name);
    if (!name) return { code: 'no-name' };
    if (!t(c.corp)) return { code: 'no-corp' };
    const h = { code: '', unassigned: ['미귀속', 'unassigned', '-'].includes(lc(c.corp)), vc: '' };
    if (h.unassigned) { if (!ctx.fullScope) return { code: 'unassigned-scoped' }; }
    else {
      const vc = resolveCorp(c.corp);
      if (!vc || !canView(vc)) return { code: 'corp-not-found' };   // 조회 밖 = 없는 법인과 같은 문구(존재 은닉)
      if (!canWrite(vc)) return { code: 'corp-forbidden' };
      h.vc = vc;
    }
    const idracHost = t(c.idrac_host); const osHost = t(c.os_host);
    if (!idracHost && !osHost) return { ...h, code: 'no-path' };
    // ③ 파일 안 중복(먼저 나온 행이 이긴다 — 뒤 행 거부)
    return { ...h, ...(dupOf(seen.name, lc(name), 'dup-name', row.line) || dupOf(seen.tag, lc(c.service_tag), 'dup-tag', row.line) || dupOf(seen.idrac, idracHost ? hostKeyOf(idracHost) : '', 'dup-idrac', row.line)
      || dupOf(seen.os, osHost ? `${hostKeyOf(osHost)}:${osPortOf(c)}` : '', 'dup-os', row.line)) };
  };
  const heads = rows.map(headOf);
  /*
   * 한 파일의 두 행이 같은 기존 항목을 가리킬 때 — **근거가 가장 센 행**의 것이다(서비스 태그 3 > 주소 2 > 이름 · 번호 1). 이름을 바꾸면서 옛 이름을 새 서버가 쓴 파일이면 한 행은 주소로, 다른 행은 이름으로
   *   같은 항목을 가리켜, 둘 다 그 항목의 갱신이 되고 뒤의 행이 옛 서버의 주소 · 비밀번호(일괄 변경한 난수 · 이 서버만의 비밀번호)를 덮었다(재현). 후보가 그 항목 하나뿐이고 근거가 더 약한 행은 신규로 본다.
   *   그 항목을 쓸 행이 거부되면 신규로 본 행도 거부한다(맨 아래 — 옛 항목이 옛 이름 · 주소로 남아 있어 같은 이름이나 주소의 항목이 둘이 된다).
   *   후보가 서로 다른 항목을 가리키는 행은 여기서 손대지 않는다(아래 existing-conflict — 이름 열만 어긋난 파일이 통째로 이름 바꿈이 되지 않게). 그 행은 **아무것도 차지하지 않는다** — 늘 거부되는데 차지하면, 주소를 이어서 옮기는 파일(web .1 → .3 · db .2 → .1)에서
   *   먼저 옮겨져야 할 행까지 거부돼 몇 번을 올려도 하나도 적용되지 않았다(재현). 한 등록부에서만 갈려도 행 전체가 거부되므로 둘 다 본다 · 갈림은 볼 수 있는 항목만으로 센다(조회 밖 항목이 다른 행의 답을 바꾸면 그 항목이 드러난다) · 근거가 같으면 그대로 둔다 · 그 경로의 주소를 적은 행만 다툰다 · 볼 수 없는 항목은 본 판정(vis)이 먼저 뺀다.
   */
  const ownIdrac = (name) => (typeof ctx.createdIdrac === 'function' ? t(ctx.createdIdrac(name)) : '');   // 엣지: 이 배포가 이 이름으로 만든 항목의 번호('' = 없음)
  //   그 기록은 이름보다 세고 주소보다 약하다(1.5) — 고친 표시 이름을 같은 판의 새 서버가 쓰면 두 행이 한 항목을 고쳐, 옮긴 서버가 등록부에서 빠졌다(재현)
  const idrHits = (c) => {
    const name = t(c.name); const tag = t(c.service_tag); const host = t(c.idrac_host); const own = host && !tag ? idrById.get(ownIdrac(name)) : null;
    //   태그가 없는 행은 그 항목의 **이름도 같을 때만** — 번호는 등록할 때의 이름이라 이름을 바꾼 뒤에도 남는다. 옛 이름을 새 서버가 쓰면 옛 서버의 주소 · 비밀번호를 말없이 덮었다(재현).
    //   신규로 본 행의 번호는 적용(onboardRun newIdrId)이 겹치지 않게 준다. 엣지에서는 이 배포가 이 이름으로 만든 항목이면 이름이 달라도 그 항목이다(엣지 관리자가 표시 이름만 고쳤다 — 예전에는 항목이 하나 더 생기고 옛 항목을 아무도 지우지 않았다).
    const byId = host ? idrById.get(tag || name) : null;
    return { byId, hits: [[tag && idrByTag.get(lc(tag)), 3], [host && idrByHost.get(hostKeyOf(host)), 2], [idrByName.get(lc(name)), 1], [byId && (tag || lc(byId.name) === lc(name)) ? byId : null, tag && !t(byId?.serviceTag) ? 3 : 1], [own, 1.5]] };   // 저장된 태그가 비었으면 번호가 등록할 때의 태그다(예전 판은 태그 칸을 비운 행이 저장된 태그를 지웠다)
  };
  const osHits = (c) => { const host = t(c.os_host); return [[host && osByHost.get(`${hostKeyOf(host)}:${osPortOf(c)}`), 2], [osByName.get(lc(c.name)), 1]]; };
  const claims = { idrac: new Map(), os: new Map() }; const yielded = [];   // 항목 번호 → { rank, line: 그 근거를 가진 행 } · 항목을 내주고 신규로 본 행
  const claim = (map, hits, line) => { for (const [e, rank] of hits) { if (!e) continue; const m = map.get(t(e.id)); if (!m || rank > m.rank) map.set(t(e.id), { rank, line }); } };   // 이름보다 센 근거는 파일 안에 하나뿐이다(태그 · 주소가 겹친 뒤 행은 앞 훑기가 거부했다)
  const diverges = (hits) => new Set(hits.filter(([e]) => e && !hiddenEx(t(e.vcenterId))).map(([e]) => t(e.id))).size > 1;
  rows.forEach((row, i) => { if (heads[i].code) return; const c = row.cells || {}; const ih = idrHits(c).hits; const oh = osHits(c); if (diverges(ih) || diverges(oh)) return; if (t(c.idrac_host)) claim(claims.idrac, ih, row.line); if (t(c.os_host)) claim(claims.os, oh, row.line); });
  /** 후보(볼 수 있는 것만) — 모두 한 항목이고 다른 행이 더 센 근거로 그 항목을 쓰면 빈 목록(= 신규). gave 에 누구에게 내줬는지 적는다. */
  const settle = (map, hits, mine, gave, kind) => {
    const e = hits[0]?.[0]; const m = e && map.get(t(e.id)); if (!mine || !m || hits.some(([x]) => x.id !== e.id) || Math.max(...hits.map(([, r]) => r)) >= m.rank) return hits;
    if (!gave.to.length) yielded.push(gave); gave.to.push({ kind, line: m.line, byTag: m.rank === 3 }); return [];
  };

  for (const [i, row] of rows.entries()) {
    const c = row.cells || {};
    const head = heads[i];
    const res = { line: row.line, name: t(c.name).slice(0, 128), corp: '', corpName: '', via: '', agent: '', action: 'reject', code: '', reason: '', warnings: [], changes: [], idrac: 'none', os: 'none', key: '', cred: '' };
    const reject = (code, extra = '') => { res.action = 'reject'; res.code = code; res.reason = `${ROW_CODE[code] || code}${extra ? ` ${extra}` : ''}`; };
    const warn = (code, extra = '', more = {}) => res.warnings.push({ code, text: `${words[code] || code}${extra ? ` ${extra}` : ''}`, ...more });
    out.push(res);
    const done = () => { summary[res.action] += 1; if (res.action !== 'reject' && res.warnings.length) summary.warn += 1; };

    // ①②③ 앞 훑기의 답
    if (head.unassigned) warn('unassigned');
    if (head.vc) { res.corp = head.vc; res.corpName = (corps.find((x) => x.id === head.vc)?.name) || head.vc; }
    if (head.code) { reject(head.code, head.extra); if (head.noName) res.name = ''; done(); continue; }
    const name = t(c.name); const vc = head.vc; const tag = t(c.service_tag); const idracHost = t(c.idrac_host); const osHost = t(c.os_host); const osPort = osPortOf(c);
    // ④ 수집 경로
    let via = lc(c.collect_via);
    if (!via) { via = 'auto'; warn('via-default'); }
    if (!VIA.includes(via)) { reject('bad-via'); done(); continue; }
    let where = 'local'; let agent = '';
    if (ctx.isEdge) {
      if (via === 'central') { reject('via-central-on-edge'); done(); continue; }
      // 반증 F9: 자기 법인 목록이 비면 '모름' — 법인이 있는 행은 거부(검사를 끄지 않는다).
      if (vc && (!Array.isArray(ctx.myCorps) || !ctx.myCorps.includes(vc))) { reject('corp-not-edge'); done(); continue; }
      res.via = 'edge';
    } else {
      const edge = vc && typeof ctx.edgeOf === 'function' ? ctx.edgeOf(vc) : null;
      if (via === 'edge') { if (!edge) { reject('no-edge'); done(); continue; } where = 'edge'; agent = edge.agent; }
      else if (via === 'auto') {
        if (!edge) where = 'local';
        else if (edge.online === true) { where = 'edge'; agent = edge.agent; }
        else { reject('auto-unknown'); done(); continue; }
      }
      res.via = where === 'edge' ? 'edge' : 'central';
      if (where === 'local' && vc && typeof ctx.rttOf === 'function') {
        const r = ctx.rttOf(vc);
        if (r && r.fresh === false) warn('rtt-stale');   // 감사 Q3: 오래된 핑 값으로 경고 · 무경고를 가르지 않는다
        else if (r && Number.isFinite(r.rttMs) && r.rttMs >= 800) warn('rtt-high', `(${r.rttMs}ms)`);
        else if (!r || !Number.isFinite(r?.rttMs)) warn('rtt-unknown');
      }
    }
    res.agent = agent;
    // ⑤ 기존 항목 대조(서로 다른 서버를 가리키면 거부). 보이지 않는 항목(범위 밖)은 대조에서 빼고 hidden 으로 적용 단계에서 막는다.
    //   반증 F16: iDRAC 은 **id 충돌**도 기존 항목이다(새 행 id = service_tag 또는 name — 그 값이 남의 항목 id 면 merge 가 덮어쓴다).
    let hidden = false;
    const vis = (e) => { if (!e) return null; if (hiddenEx(t(e.vcenterId))) { hidden = true; return null; } return e; };
    //   범위 밖 판정(vis)은 번호만 겹친 항목에도 한다(이름이 달라도 — 지금처럼 적용에서 막는다).
    const ih = idrHits(c); const byId = vis(ih.byId); const visible = (hits) => hits.map(([e, r]) => [vis(e), r]).filter(([e]) => e);
    const gave = { res, to: [] }; const gaveOf = (kind) => { const g = gave.to.find((x) => x.kind === kind); return g ? `(이 이름이나 주소의 기존 등록은 이 파일의 ${g.line}행이 씁니다)` : ''; };
    const idrCands = settle(claims.idrac, visible(ih.hits), !!idracHost, gave, 'iDRAC').map(([e]) => e);
    if (idrCands.some((e) => e.id !== idrCands[0].id)) { reject('existing-conflict', '(iDRAC 등록부)'); done(); continue; }
    const exIdr = idrCands[0] || null;
    const osCands = settle(claims.os, visible(osHits(c)), !!osHost, gave, 'OS 계정').map(([e]) => e);
    if (osCands.some((e) => e.id !== osCands[0].id)) { reject('existing-conflict', '(OS 계정 등록부)'); done(); continue; }
    const exOs = osCands[0] || null;
    // 반증 F17 · 감사 L-2: 엣지 배포 행도 범위 대조(행의 법인) · F14: 배포에서 뺐지만 엣지가 아직 반영하지 않은 행(제거 대기)도 같은 이름이면 겹친다.
    const exEdge0 = edgeRowByName.get(lc(name)) || null;
    const exEdge = exEdge0 && hiddenEx(t(exEdge0.corp)) ? ((hidden = true), null) : exEdge0;
    const pend0 = pendingByName.get(lc(name)) || null;
    const pend = pend0 && hiddenEx(t(pend0.corp)) ? ((hidden = true), null) : pend0;
    for (const ex of [exIdr, exOs, exEdge && { vcenterId: exEdge.corp }]) {
      if (!ex) continue;
      const exVc = t(ex.vcenterId);
      if (!exVc) { if (!ctx.fullScope) { reject('existing-unassigned'); break; } }
      else if (!canWrite(exVc)) { reject('existing-forbidden'); break; }
    }
    if (res.code) { done(); continue; }
    // 반증 F8 · 감사 M-3: 엣지 적용은 '이 배포가 만든 항목' 또는 자기 법인 귀속 항목만 갱신한다(엣지 관리자가 손으로 둔 항목은 이름이 같아도 건드리지 않는다).
    if (typeof ctx.canUpdateExisting === 'function' && ((exIdr && !ctx.canUpdateExisting(exIdr, 'idrac')) || (exOs && !ctx.canUpdateExisting(exOs, 'os')))) { reject('existing-conflict', '(이 배포가 만들지 않은 항목)'); done(); continue; }
    if (where !== 'edge' && (exEdge || pend)) { reject('edge-to-central'); done(); continue; }
    // ⑥ 자격 칸 — 공통 계정 · 키(값은 결과에 싣지 않는다).
    //   엣지 배포 행(중앙 → 엣지)은 이름을 **엣지가 자기 저장소에서** 찾는다 — 중앙은 이름 꼴만 본다(키 · 비밀은 법인 밖으로 나가지 않는다).
    const remote = where === 'edge';
    const edgeHad = (f) => (remote ? (exEdge && lc(exEdge.agent) === lc(agent) ? t(exEdge[f]) : '') : null);   // 주소의 표기 검사 — 엣지로 가는 행은 그 엣지에 배포한 주소와 견준다(중앙의 등록부에 있어도 엣지에는 새 주소라, 여기서 받으면 중앙에서 지운 뒤 엣지가 거절한다)
    const nameOk = (v) => NAME_RE.test(v);
    /*
     * 메인 결정(감사 H-1 · 반증 F1 · F1-b): 저장된 비밀(공통 계정 · SSH 키)을 **주소에 묶는 것**은 그 비밀을 관리하는 등급과 같다 — 설정 소유자 등급 + 본인 OTP.
     *   판정은 bindRule.bindDecision **하나**(bm-storage 라우트 · 등록부 choke point 와 같은 함수 — r3 재검증 R-N1: 'os_cred 빈칸 + os_key=password + 새 주소'
     *   는 적용 계획이 기존 credRef 를 새 주소로 잇는데(plan.os.credRef) 예전 판정은 이름을 쓰는 행만 묶음으로 봤다).
     *   소유자가 아니면 **계정 · 키를 찾기 전에** 거부한다(다른 법인 계정 · 없는 키를 가르는 오라클을 만들지 않는다) — 그래서 여기는 이름 토큰으로 본다.
     *   찾은 뒤에는 적용 본문(osWriteOf) 그대로 bindOfWrite 로 한 번 더 본다(등록부 choke point 와 같은 입력 — 계정의 실제 계정명 등).
     */
    const ownerOk = typeof ctx.ownerTier === 'function' ? ctx.ownerTier(row) === true : !!ctx.ownerTier;   // 엣지 적용: 중앙이 승인한 행만(bindOk)
    const osCredRaw = t(c.os_cred); const osKeyRaw = t(c.os_key); const idracCredRaw = t(c.idrac_cred);
    const usesOsAcc = !!osHost && !!osCredRaw && !INDIVIDUAL.has(lc(osCredRaw)) && !/^(개별|individual|user)\s*:/i.test(osCredRaw);
    const usesKey = !!osHost && !!osKeyRaw && lc(osKeyRaw) !== 'password';
    const usesIdracAcc = !!idracHost && !!idracCredRaw && !INDIVIDUAL.has(lc(idracCredRaw));
    let binds = bindNameDecision({ remote, agent, exOs, exIdr, exEdge, osHost, osPort, idracHost, osCredRaw, osKeyRaw, idracCredRaw, usesOsAcc, usesKey, usesIdracAcc, nameOfAcc, nameOfKey, idrCopyName });
    if (binds && !ownerOk) { reject('bind-owner-only'); done(); continue; }
    const credOk = (acc) => accountCorpOk(acc.corp, vc);   // 6회차 A2: 공통 계정 저장의 서버 대조와 같은 함수(placement.accountCorpOk)
    let idracAcc = null; let idracCredName = '';
    const idracCred = t(c.idrac_cred);
    if (idracHost) {
      if (idracCred && !INDIVIDUAL.has(lc(idracCred))) {
        if (remote) { if (!nameOk(idracCred)) { reject('idrac-cred-missing'); done(); continue; } idracCredName = idracCred; res.cred = idracCred; }
        else {
          idracAcc = typeof ctx.accountByName === 'function' ? ctx.accountByName('idrac', idracCred) : null;
          if (!idracAcc) { reject('idrac-cred-missing'); done(); continue; }
          if (!credOk(idracAcc)) { reject('cred-other-corp'); done(); continue; }
          res.cred = idracAcc.name; idracCredName = idracAcc.name;
        }
      } else if (!exIdr) { reject('idrac-cred-required', gaveOf('iDRAC')); done(); continue; }
      else if (remote && !(typeof ctx.edgeHasIdrac === 'function' && ctx.edgeHasIdrac({ vc, agent, host: idracHost }) === true)) { reject('edge-idrac-cred'); done(); continue; }
    }
    let osAcc = null; let osUser = ''; let keyRef = ''; let osAuth = ''; let osCredName = ''; let osKeyName = '';
    const osCred = t(c.os_cred); const osKey = t(c.os_key);
    if (osHost) {
      const indiv = /^(개별|individual|user)\s*:\s*(.+)$/i.exec(osCred);
      if (indiv) osUser = indiv[2].trim().slice(0, 128);
      else if (osCred && !INDIVIDUAL.has(lc(osCred))) {
        if (remote) { if (!nameOk(osCred)) { reject('os-cred-missing'); done(); continue; } osCredName = osCred; }
        else {
          osAcc = typeof ctx.accountByName === 'function' ? ctx.accountByName('os', osCred) : null;
          if (!osAcc) { reject('os-cred-missing'); done(); continue; }
          if (!credOk(osAcc)) { reject('cred-other-corp'); done(); continue; }
          osCredName = osAcc.name;
        }
        res.cred = res.cred ? `${res.cred} · ${osCredName}` : osCredName;
      } else if (!exOs) { reject('os-cred-empty', gaveOf('OS 계정')); done(); continue; }
      else if (remote) { reject('edge-os-cred'); done(); continue; }
      if (lc(osKey) === 'password') {
        osAuth = 'password'; osKeyName = 'password';
        if (osAcc && !osAcc.hasPassword) { reject('password-no-secret'); done(); continue; }
        if (!osAcc && !osCredName) warn('os-password-later');
      } else if (osKey) {
        if (remote) { if (!nameOk(osKey)) { reject('key-missing'); done(); continue; } osKeyName = osKey; res.key = osKey; }
        else {
          const k = typeof ctx.keyByName === 'function' ? ctx.keyByName(osKey) : null;
          if (!k) { reject('key-missing'); done(); continue; }
          if (k.status === 'retired') { reject('key-retired'); done(); continue; }
          keyRef = k.id; res.key = k.name; osKeyName = k.name;
        }
      }
    }
    if (remote) warn('edge-names');
    // ⑦ 저장 규칙 검증(복제하지 않는다 — 등록부 함수)
    const mountsIn = listOf(c.mounts);
    const sm = typeof ctx.sanitizeMounts === 'function' ? ctx.sanitizeMounts(mountsIn.length ? mountsIn : ['/']) : { mounts: mountsIn, errors: [] };
    if (osHost && !mountsIn.length && !exOs) warn('mounts-default');
    const portWas = Number(exOs ? exOs.port : t(exEdge?.osHost) ? exEdge.osPort : 0) || 22; if (osHost && !t(c.os_port) && portWas !== 22) warn('os-port-default', `(지금 등록된 포트 ${portWas})`);   // 파일에는 보이지 않는 변경이다
    const en = boolOf(c.enabled);
    if (en === undefined) { reject('bad-enabled'); done(); continue; }
    if (t(c.note).length > 500) { reject('bad-note'); done(); continue; }
    const osBody = osHost ? {
      host: osHost, port: osPort, username: osAcc ? osAcc.username : (osUser || (exOs ? exOs.username : '')),
      mounts: sm.mounts.length ? sm.mounts : (exOs?.mounts || ['/']),
    } : null;
    if (osBody) {
      if (sm.errors?.length) { res.action = 'reject'; res.code = 'bad-mounts'; res.reason = `mounts: ${String(sm.errors[0]).slice(0, 200)}`; done(); continue; }
      const issue = typeof ctx.osIssue === 'function' ? ctx.osIssue({ ...osBody, username: osBody.username || 'root' }, edgeHad('osHost')) : null;
      if (issue) { res.action = 'reject'; res.code = 'os-invalid'; res.reason = `os_host: ${issue}`; done(); continue; }
    }
    // 반증 F3: keepCred 는 os_cred 와 os_key 가 **둘 다** 비었을 때만 — os_key 만 바꾼 행은 키 · 인증 방식을 실제로 바꾸고 공통 계정만 잇는다.
    const osPlan = osHost ? { id: exOs ? exOs.id : '', host: osHost, port: osPort, username: osBody.username, credRef: osAcc ? osAcc.id : (osCred ? '' : (exOs?.credRef || '')),
      keyRef: osKey ? keyRef : (osCred ? '' : (exOs?.keyRef || '')), osAuth: osKey ? osAuth : (osCred ? '' : (exOs?.osAuth || '')), keepCred: !osCred && !osKey && !!exOs, mounts: osBody.mounts, existing: !!exOs } : null;
    // r3(R-N1): 찾은 뒤 — 적용이 등록부에 보낼 본문 그대로 choke point 와 같은 함수로 본다(이름 판정이 놓친 묶음이 있으면 여기서 잡는다).
    const wb = osPlan && !remote ? osWriteOf(osPlan, exOs) : null; const b = wb && bindOfWrite(exOs, wb);
    const lineLost = !!osPlan && !!exOs && typeof ctx.osSplitDrops === 'function' && ctx.osSplitDrops(exOs, wb) === true;   // 이 행이 이 서버만의 비밀번호(공통 계정에 묶인 서버의 줄)를 지우는가 — 지금 쓰든 잠들어 있든, 어느 계정을 골랐든 답은 하나다. 엣지로 옮기면(wb 없음) 중앙 항목째 빠진다
    const byLine = !!b && !!exOs && splitUsed({ ...exOs, ...wb }); const noLine = byLine && typeof ctx.osSplitDrops === 'function' && ctx.osSplitDrops(exOs) === false;   // 적용한 뒤 공통 계정의 비밀번호가 아니라 그 계정에 묶인 이 서버만의 비밀번호로 붙는가 · 그런데 그 값이 앞서 지워졌는가(그러면 지금도 붙지 못한다: refs 의 split-missing). 이 행이 지우는 것은 위의 lineLost 다
    if (b && !binds && b.binds) {
      if (!ownerOk) { reject('bind-owner-only'); done(); continue; }
      binds = true;
    }
    /*
     * 4회차 점검 D1: 이 쓰기 뒤 **효력 키**(서버 키 → 공통 계정 기본 키 · 비밀번호 고정이면 없음)를 이 서버(행 법인 · 이름)에 써도 되는가 —
     *   판정은 placement.keyWriteIssue(= keyPlacementIssue · 접속 때 resolveOsAuth 와 같은 함수). 효력 참조는 적용 본문 그대로 bindOfWrite 로(등록부가 저장할 값).
     *   폴더 밖은 거부(B-4 '쓰기 전에 거절') · 허용 기능에 없는 수집은 경고 · 키 · 법인 · 이름이 그대로인 갱신은 판정하지 않는다(이 쓰기가 만든 문제가 아니다).
     *   엣지 배포 행(remote)은 중앙이 키를 모른다 — 엣지 적용이 같은 분석으로 자기 키를 본다(엣지 노드는 isEdge · remote 아님).
     */
    if (b && typeof ctx.effectiveKeyOf === 'function') {
      const after = ctx.effectiveKeyOf({ key: b.key, cred: b.cred, osAuth: wb.osAuth !== undefined ? wb.osAuth : (exOs?.osAuth === 'password' ? 'password' : '') });
      const before = exOs ? { keyId: ctx.effectiveKeyOf(entryTokens(exOs))?.id || '', vcenterId: exOs.vcenterId, name: exOs.name } : null;
      const ki = keyWriteIssue(after, { vcenterId: vc, name }, before);
      if (ki.folder) { reject('key-folder'); done(); continue; }
      if (ki.blocked.length) warn('key-feature', `— 막히는 수집: ${featureLabels(ki.blocked)}`);
      // 일괄 변경으로 바꾼 자기 비밀번호(또는 그 뒤에 고른 키)로 붙던 서버가 이 쓰기 뒤 공통 계정의 비밀번호로 붙는다 — 사람이 그 행을 확인해야 적용한다. 나눈 줄이 있으면 지금 쓰는 쪽이 말한다(두 번 말하지 않는다)
      //   말하지 않는 행: 고른 계정의 나눈 줄이 깨어난다(공통 계정의 비밀번호는 나가지 않는다 — 그 줄의 값이 없으면 붙지 못하고, 그 말은 아래에서 한다) · 바꾼 값이 그 계정의 비밀번호와 같다(한 값으로 맞춘 회차 — 이름이 같을 때만 안다)
      const own = osAcc && exOs && !after ? changedOwn(exOs, true) : '';
      const ownNow = !!own && !byLine
        && !(lc(wb.username) === (lc(exOs.username) || 'root') && typeof ctx.osSamePassword === 'function' && ctx.osSamePassword(exOs, osAcc.id));
      if (ownNow) {
        warn(own.endsWith('unknown') ? 'os-rotated-unknown' : 'os-rotated-shared'); if (b.moved) warn('os-rotated-dropped');   // 접속처(주소 · 포트 · 계정)가 바뀌면 등록부가 저장된 비밀번호를 버린다
        res.needConfirm = true;
      }
      // 로그인 이름이 같은 다른 공통 계정으로 **바꾸는** 행 — 이 서버만의 비밀번호가 잠들고 그 계정의 공통 비밀번호가 나간다. 막지 않는다(서버의 비밀번호를 맞춘 뒤 옮기는 것은 정상 길). 키로 붙으면 비밀번호가 나가지 않는다
      if (!ownNow && osAcc && exOs && !after && (t(exOs.credRef) !== osAcc.id || before.keyId) && typeof ctx.osSplitOther === 'function' && ctx.osSplitOther(exOs, osAcc.id)) warn('os-split-other', lineLost ? splitOtherMoved(ctx.osVault === false) : '');
    }
    let idrHostNorm = '';
    // 계정을 적지 않은 행이 같은 접속처를 다르게 적은 것뿐이면(기본 포트 · 스킴 없음) 저장된 표기를 그대로 둔다 — 표기만 바꿔 저장해도 접속처가 바뀐 것으로 읽혀 비밀번호가 지워졌다(재현)
    const sameHost = !remote && !!exIdr && !idracAcc && typeof ctx.idracSameHost === 'function' && ctx.idracSameHost(exIdr, idracHost); const idrHost = sameHost ? exIdr.host : idracHost;
    if (idracHost) {
      const r = typeof ctx.idracIssue === 'function'
        ? ctx.idracIssue({ id: exIdr ? exIdr.id : (tag || name), name, host: idrHost, username: idracAcc ? idracAcc.username : (exIdr ? exIdr.username : 'pending'), serviceTag: tag, vcenterId: vc }, exIdr, edgeHad('idracHost'))
        : { issue: null, host: idrHost };
      if (r.issue) { res.action = 'reject'; res.code = 'idrac-invalid'; res.reason = `idrac_host: ${r.issue}`; done(); continue; }
      idrHostNorm = r.host;
    }
    // 일괄 변경으로 바꾼 iDRAC(같은 장비 · 같은 계정)은 공통 계정의 비밀번호로 덮지 않는다 — 적용(onboardRun.js)과 같은 판정(idrac/registry.js keepsRotatedPassword)이라 여기서 말한 대로 된다
    const rotated = (want) => !!exIdr && typeof ctx.idracKeepsRotated === 'function' && ctx.idracKeepsRotated(exIdr, want);
    const idracKept = !!idracAcc && rotated({ host: idrHostNorm, username: idracAcc.username });
    if (idracKept) warn('idrac-rotated-kept');   // 서비스 태그가 다른 행도 같다 — 바로잡은 것인지 장비를 바꾼 것인지 모른다(그 글이 새 장비의 비밀번호를 넣을 자리를 말한다)
    else if (where === 'edge' && idracHost && rotated({ host: idrHostNorm })) warn('idrac-rotated-edge');
    else if (idracAcc && rotated({ host: idrHostNorm })) warn('idrac-rotated-user');
    else if ((idracAcc || (where === 'edge' && idracHost)) && rotated({})) warn(where === 'edge' ? 'idrac-rotated-moved-edge' : 'idrac-rotated-moved');
    else if (remote && idracHost && exEdge && lc(exEdge.agent) === lc(agent) && typeof ctx.edgeIdracRotated === 'function' && ctx.idracEndpoint(exEdge.idracHost) !== ctx.idracEndpoint(idracHost)) {
      // 중앙에는 항목이 없고 엣지에만 있는 장비 — 엣지는 주소가 바뀐 행의 비밀번호를 덮는다(다른 엣지로 가는 행이면 그 엣지에 그 값이 없다)
      const by = ctx.edgeIdracRotated(exEdge); if (by !== false) warn(by === null ? 'idrac-edge-rotated-unknown' : 'idrac-edge-rotated-moved');
    }
    // 계정을 적지 않은 행 — 접속처가 바뀌면 저장(등록부)이 비밀번호를 버린다. 같은 함수로 물어 그렇게 말한다(있던 것만 · 못 연 암호문도 있던 것이다). 엣지로 옮기는 행은 위의 글이 말한다
    if (exIdr && idracHost && !idracAcc && !idracCredName) {
      const dropped = !remote && (exIdr.hasPassword === true || rotated({})) && typeof ctx.idracDropsPassword === 'function' && ctx.idracDropsPassword(exIdr, { host: idrHostNorm });
      if (dropped) warn('idrac-cred-dropped', rotated({}) ? '지우는 값은 비밀번호 일괄 변경으로 바꾼 값입니다 — 같은 장비의 주소만 옮긴 것이면 그 비밀번호를 넣으세요.' : '');
      else if (!idracCred) warn('idrac-cred-kept');
    }
    // 번호(등록할 때의 이름)는 같은데 이름이 달라 다른 항목으로 본 행 — 옛 이름을 새 서버가 쓴 것인지, 같은 장비를 옮긴 것인지 가릴 수 없어 말한다
    if (idracHost && !exIdr && byId && byId.type !== 'ome' && !claims.idrac.has(t(byId.id))) warn('idrac-id-renamed', `(‘${t(byId.name).slice(0, 128)}’ · ${t(byId.host).slice(0, 253).replace(/^https?:\/\//i, '')})`);
    // 이 서버만의 비밀번호 — 엣지로 옮기면 중앙 항목과 함께 지워지고 엣지는 그 값을 모른다. 되돌릴 수 없으므로 사람이 그 행을 따로 확인해야 적용한다(onboardRun.applyOnboard). 주소만 바꾸는 행은 말한다
    //   자기 비밀번호를 일괄 변경으로 바꾼 서버도 같다 — 그 값은 이 등록에만 있다(사람이 넣은 비밀번호는 아래 os-cred-dropped-edge 가 말한다)
    if (osHost && (splitUsed(exOs) || (where === 'edge' && ['used', 'unknown'].includes(ownRotated(exOs))))) {
      const moved = hostKeyOf(exOs.host) !== hostKeyOf(osHost) || (Number(exOs.port) || 22) !== osPort;
      if (where === 'edge') { warn('os-split-edge'); res.needConfirm = true; }
      else if (moved && (osPlan.keepCred || splitUsed({ ...exOs, ...osWriteOf(osPlan, exOs) }))) warn('os-split-moved');   // 다른 계정 · 키를 고른 행은 그것으로 수집한다
    }
    /*
     * 이 행을 적용하면 저장된 비밀번호와 계정이 어떻게 되는가 — 등록부가 저장할 때와 같은 판정(위 b)으로 말한다: 접속처(주소 · 포트 · 계정)가 바뀌면 등록부는 저장된 비밀번호와, 이 행이 다시 고르지 않은 계정을 버린다.
     *   예전에는 파일의 칸만 보고 말해, 지우면서 ‘기존 OS 계정을 그대로 둡니다’ 라고 했고(일괄 변경으로 바꾼 값도 확인 없이 지웠다) 저장된 비밀번호로 계속 붙는 ‘개별:계정’ 행에는 ‘인증 수단이 없습니다’ 라고 했다(재현).
     *   **지운다고 이미 말한 행**(told)에는 또 말하지 않는다. 지운다고 하지 않는 경고(os-split-other · os-rotated-shared …)를 함께 세던 판은 다른 공통 계정을 고르면서 주소 · 포트를 옮기는 행이 이 서버만의 비밀번호를 말없이 지웠다(6E 반증 R5).
     */
    let noAuth = () => null; const told = res.warnings.some((w) => ['os-split-moved', 'os-split-edge', 'os-rotated-dropped'].includes(w.code));
    /**
     * 저장된 비밀번호를 지운다는 말과 어느 값인지 — 지우는 값은 둘이다: 서버 칸의 자기 비밀번호(own: 일괄 변경으로 바꾼 값인가 · '' = 사람이 넣은 값이거나 지우지 않는다)와 이 서버만의 비밀번호(lineLost).
     *   사람이 그 행을 확인해야 적용하는 것은 바꾼 자기 비밀번호(모름 포함)를 지우는 행과 엣지로 옮기는 행이다(사람이 넣은 비밀번호만 지우고 키를 고른 행은 말만 한다 — 그 키로 붙는다). 중앙에 남는 서버의 줄을 지우는 행은 말만 한다 — os-split-moved 와 같은 규칙이다(배포판의 규칙 — bmOnboardSplit store-4 · stq-4).
     */
    const lost = (code, own, left = false) => {
      const what = own.endsWith('unknown') ? '키볼트를 읽지 못해, 지우는 값이 비밀번호 일괄 변경으로 바꾼 값인지 모릅니다.'
        : own ? `지우는 값은 비밀번호 일괄 변경으로 바꾼 값입니다${left ? '.' : own === 'idle' ? '(지금은 키나 공통 계정으로 접속합니다).' : ' — 같은 서버의 주소만 옮긴 것이면 그 비밀번호를 넣으세요.'}`
          : lineLost ? `지우는 값에 이 서버만의 비밀번호가 들어 있습니다${splitUsed(exOs) ? '' : '(지금은 쓰지 않습니다)'}.` : '';
      const ask = !!own || (remote && (lineLost || !osKey || lc(osKey) === 'password')); warn(code, [what, ask ? '이 행은 따로 확인해야 적용합니다.' : ''].filter(Boolean).join(' ')); if (ask) res.needConfirm = true;
    };
    if (b && !told) {
      const had = !!exOs && !!(t(exOs.credRef) || t(exOs.keyRef) || inherits(exOs)); const ownLost = !!exOs?.hasPassword && b.moved;
      const keeps = !!(b.key || b.cred) || (!!exOs?.hasPassword && !b.moved) || (inherits(exOs) && inherits({ ...exOs, host: osHost, port: osPort, vcenterId: vc })); const left = keeps && !noLine;   // 적용한 뒤에도 계정이 남는가 · 붙을 것이 남는가
      const same = !!osAcc && ownLost && lc(wb.username) === (lc(exOs.username) || 'root') && typeof ctx.osSamePassword === 'function' && ctx.osSamePassword(exOs, osAcc.id);   // 고른 공통 계정의 비밀번호와 같은 값 — 잃는 것이 없다
      const own = ownLost && !same ? changedOwn(exOs, !!osAcc) : '';
      if (byLine && lineLost) { if (own) lost('os-split-moved', own); else warn('os-split-moved'); }   // 잠들어 있던 줄을 깨우면서 옮기는 행 — 그 줄로 붙는데 값이 지워져 붙지 못한다
      else if (own || lineLost || (!osAcc && ownLost)) lost(left ? 'os-cred-dropped-other' : 'os-cred-dropped', own, left);   // 사람이 넣은 비밀번호를 공통 계정으로 바꾸는 행은 그것이 그 행의 뜻이라 말하지 않는다
      else if (osPlan.keepCred && !keeps && had) warn('os-ref-dropped');
      else if (osPlan.keepCred && !b.moved) warn('os-cred-kept');
      else if (!left && (noLine || osAuth !== 'password')) noAuth = () => (had && res.action === 'unchanged' ? null : noLine ? '고른 공통 계정으로 붙을 때 쓰는 이 서버만의 비밀번호가 지워져 있습니다.' : '');   // 바뀌는 것이 없으면 적용되지 않는다 — 지금 쓰는 계정으로 계속 붙는다
    } else if (remote && osHost) {
      //   중앙의 항목은 값과 함께 지워진다(그 값으로 붙고 있던 서버는 위의 os-split-edge 가 말했다). 사람이 넣은 비밀번호도 말한다 — 이 포탈에만 적어 둔 값일 수 있다(말없이 지우던 것을 재현). 공통 계정을 고른 행은 그것이 그 행의 뜻이다
      const own = told ? '' : changedOwn(exOs, true); if (own || (!told && (lineLost || (exOs?.hasPassword === true && !osCredName)))) lost('os-cred-dropped-edge', own);
      //   엣지의 등록부는 중앙이 모른다 — 접속처와 담당 엣지가 그대로인 행은 그 서버의 비밀번호를 건드리지 않으므로 인증 수단이 없다고 하지 않는다. 바뀌면 엣지가 저장된 비밀번호를 버린다(접속처의 꼴은 bindNameDecision 과 같다)
      const spot = (r, who = '') => addrKey(hostKeyOf(r.osHost), r.osPort, who); const at = (r) => spot(r, t(r.osUser) || (t(r.osCred) ? `\u0001${lc(r.osCred)}` : '')); const was = t(exEdge?.osHost) ? exEdge : null;
      const next = { osHost, osPort, osUser, osCred: osCredName }; const here = !!was && lc(was.agent) === lc(agent); const stays = here && at(was) === at(next);
      //   공통 계정으로 붙던 행을 개별 이름으로 바꾸면 중앙은 답을 모른다 — 그 공통 계정의 로그인 이름이 이 이름과 같으면 엣지는 지금 계정으로 계속 붙을 수 있다(6E 반증 R6 — 재현)
      const may = here && !!t(was.osCred) && spot(was) === spot(next); noAuth = () => (stays || osCredName || osKey ? null : may ? '엣지가 지금 쓰는 공통 계정의 로그인 이름이 이 이름과 같으면 그대로 접속할 수도 있습니다.' : '');
      const by = was && !stays && typeof ctx.edgeOsRotated === 'function' ? ctx.edgeOsRotated(was) : false; const names = by && typeof ctx.edgeOsRotated.names === 'function' ? ctx.edgeOsRotated.names(was) : [];
      if (by !== false) { warn(by === null ? 'os-edge-rotated-unknown' : 'os-edge-rotated-moved', '', names.length ? { names: names.length > 3 ? [...names.slice(0, 3), '…'] : names } : {}); res.needConfirm = true; }   // 이름은 글에 섞지 않는다 — 확인 상자는 같은 글을 한 번만 보이고, 이름은 그 행의 줄에 보인다(bmOnboardText.askLineOf)
    }
    // ⑧ 분류 · 용도 · 역할 · 스위치(형식)
    const cls = lc(c.class);
    if (cls && !CLASSES.includes(cls)) { reject('bad-class'); done(); continue; }
    const apps = listOf(c.purposes);
    if (apps.some((a) => !(ctx.knownApps || []).includes(a))) { reject('bad-purpose'); done(); continue; }
    const role = lc(c.role);
    if (role && !(ctx.knownRoles || []).includes(role)) { reject('bad-role'); done(); continue; }
    if ((cls || apps.length || role) && !tag) warn('purpose-no-tag');
    // 감사 M-2 · 반증 F10: class(함대 분류 — exclude 포함)는 전 법인 설정(기존 PUT /fleet/tag = fleetFullScopeOnly) → 전체 범위만.
    if (cls && tag && !ctx.fullScope) { reject('class-full-scope'); done(); continue; }
    // purposes · role 은 그 service_tag 가 **쓰기 범위 안 수집 대상**으로 해석될 때만(purposeWrite 와 같은 판정: 조회 밖 = 없음 · 쓰기 밖 = 403).
    let purposeOk = (apps.length || role) && !!tag;
    let purposeKey = ''; let purposeClearPair = '';
    if (purposeOk && typeof ctx.tagTarget === 'function') {
      const tt = ctx.tagTarget(tag);
      const tvc = tt ? t(tt.vcenterId) : '';
      if (!tt || (tvc ? !canView(tvc) : !ctx.fullScope)) { purposeOk = false; warn('purpose-unresolved'); }
      else if (tvc ? !canWrite(tvc) : false) { reject('purpose-forbidden'); done(); continue; }
      // 2차 재확인 G1: 공통 태그면(같은 태그 서버가 여럿 · 공통 기본값 · 둘 이상 법인) 어느 서버 것인지 몰라 적용하지 않는다 — 상세 화면에서 서버마다.
      else if (tt.common === true) { purposeOk = false; warn('purpose-common-tag'); }
      else { purposeKey = t(tt.purposeKey); purposeClearPair = t(tt.clearPair); }
    }
    // 반증 F4: OS 만 등록한 행이 이 노드 함대(iDRAC · vCenter)에 없으면 성능 수집 대상이 아니다 — 결과가 말한다(대상 집합은 바꾸지 않는다).
    if (osHost && !idracHost && where !== 'edge' && typeof ctx.fleetHas === 'function' && !ctx.fleetHas({ name, osHost, tag })) warn('os-only-untracked');
    const sw = t(c.switch_port);
    if (sw) {
      const parts = listOf(sw);
      if (parts.some((p) => !/^[A-Za-z0-9._-]{1,32}\s*=\s*[A-Za-z0-9._-]{1,64}\s*:\s*[A-Za-z0-9/._-]{1,32}$/.test(p))) { reject('bad-switch'); done(); continue; }
      warn('switch-later');
    }
    // ⑨ 무엇이 바뀌는가(갱신 · 변화 없음) — 경로 변경 · 주소 변경 경고
    const prevVia = exOs?.collectVia || (exEdge ? 'edge' : (exIdr || exOs ? 'central' : ''));
    if (prevVia && res.via && prevVia !== res.via && !(prevVia === 'auto')) warn('via-moved', `(${prevVia} → ${res.via})`);
    if (exOs && osHost && hostKeyOf(exOs.host) !== hostKeyOf(osHost)) warn('address-moved');
    if (where === 'edge') warn('edge-deploy', `(${agent})`);
    // 같은 엣지(또는 같은 법인)의 행만 — 사설 주소는 법인마다 겹친다. 못 보는 법인의 이름은 드러내지 않는다
    const sameAddr = [...(osHost ? edgeByAddr.get(`os ${hostKeyOf(osHost)}:${osPort}`) || [] : []), ...(idracHost ? edgeByAddr.get(`idrac ${hostKeyOf(idracHost)}`) || [] : [])]
      .filter((r) => lc(r.name) !== lc(name) && !hiddenEx(t(r.corp)) && ((where === 'edge' && lc(r.agent) === lc(agent)) || (!!vc && t(r.corp) === vc)));
    if (sameAddr.length) warn(where === 'edge' ? 'edge-same-address' : 'edge-same-address-central', `(${[...new Set(sameAddr.map((r) => t(r.name)))].slice(0, 3).join(', ')})`);
    const changes = [];
    const differs = (a, b) => t(a) !== t(b);
    if (idracHost) {
      if (!exIdr) res.idrac = 'new';
      else {
        if (differs(exIdr.name, name)) changes.push('name');   // 이름만 다른 행을 ‘변화 없음’ 으로 두면 바뀌지 않는다 — 엣지는 옛 이름의 항목을 배포에서 빠진 것으로 보고 지웠다(재현)
        if (!idracKept && differs(exIdr.host, idrHostNorm)) changes.push('idrac_host');   // 그대로 두는 행은 저장된 주소(같은 장비의 다른 표기)도 그대로다
        if (differs(exIdr.serviceTag, tag) && tag) changes.push('service_tag');
        if (differs(exIdr.vcenterId, vc)) changes.push('corp');
        if (idracAcc && differs(exIdr.username, idracAcc.username)) changes.push('idrac_cred');
        if (en !== null && (exIdr.enabled !== false) !== en) changes.push('enabled');
        res.idrac = 'update';
      }
    }
    if (osHost) {
      if (!exOs) res.os = 'new';
      else {
        if (differs(exOs.name, name)) changes.push('name');
        if (hostKeyOf(exOs.host) !== hostKeyOf(osHost) || (Number(exOs.port) || 22) !== osPort) changes.push('os_host');
        if (osBody.username && differs(exOs.username, osBody.username)) changes.push('os_cred');
        if (keyRef && differs(exOs.keyRef, keyRef)) changes.push('os_key');
        if (osAcc && differs(exOs.credRef, osAcc.id)) changes.push('os_cred');
        if (osAuth && differs(exOs.osAuth, osAuth)) changes.push('os_key');
        if (mountsIn.length && sm.mounts.join(';') !== (exOs.mounts || []).join(';')) changes.push('mounts');
        if (differs(exOs.vcenterId, vc)) changes.push('corp');
        if (res.via && differs(exOs.collectVia, via)) changes.push('collect_via');
        if (en !== null && (exOs.enabled !== false) !== en) changes.push('enabled');
        if (t(c.note) && differs(exOs.note, c.note)) changes.push('note');
        res.os = 'update';
      }
    }
    if (where === 'edge' && (exIdr || exOs)) changes.push('collect_via');   // 중앙 항목 → 엣지 배포 목록
    let edgeBindKeep = false;
    if (where === 'edge' && exEdge) {
      const next = edgeRowFromPlan({ name, vc, tag, idracHost, osHost, osPort, mounts: osBody ? osBody.mounts : [], enabled: en, note: t(c.note), cls, apps, role,
        idracCred: idracCredName, osCred: osCredName, osUser, osKey: osKeyName }, agent);
      if (edgeRowDiffers(exEdge, next)) changes.push('edge-row');
      if (lc(exEdge.agent) !== lc(agent)) changes.push('collect_via');
      // r3: 묶음 칸(주소 · 이름)이 그대로인 행은 앞 배포의 승인(bindOk)을 잇는다 — 엣지가 그 행을 다시 적용할 때(앞 적용 실패 등) 승인 없이 거부되지 않게.
      edgeBindKeep = exEdge.bindOk === true && lc(exEdge.agent) === lc(agent) && !EDGE_BIND_KEYS.some((k) => JSON.stringify(exEdge[k] ?? null) !== JSON.stringify(next[k] ?? null));
    }
    if (where !== 'edge' && exEdge) changes.push('collect_via');           // 엣지 배포 목록 → 중앙
    if (cls || (purposeOk && (apps.length || role))) changes.push('tags');
    res.changes = [...new Set(changes)];
    const isNew = where === 'edge' ? (!exEdge && !exIdr && !exOs) : (res.idrac === 'new' || res.os === 'new');   // 반증 F17: 배포 행이 있으면 '갱신'
    res.action = isNew ? 'new' : (res.changes.length ? 'update' : 'unchanged'); const none = noAuth(); if (none !== null) warn('os-no-auth', none);
    // 적용 계획(비밀 없음 — 이름 · id 참조만). apply 가 그대로 쓴다.
    res.plan = {
      where, agent, vc, name, tag,
      idrac: idracHost ? { id: exIdr ? exIdr.id : (tag || name), host: idrHost, accountId: idracAcc ? idracAcc.id : '', accountName: idracAcc ? idracAcc.name : '', keepCred: !idracAcc && !!exIdr, existing: !!exIdr } : null,
      os: osPlan,
      enabled: en, note: t(c.note), cls, apps: purposeOk ? apps : [], role: purposeOk ? role : '', via,
      ...(purposeOk && purposeKey ? { purposeKey } : {}), ...(purposeOk && purposeClearPair ? { purposeClearPair } : {}),   // G1: 저장 키(상세 화면과 같은 규칙)
      edgeNames: { idracCred: idracCredName, osCred: osCredName, osUser, osKey: osKeyName },
      moveFromEdge: where !== 'edge' && !!exEdge ? lc(exEdge.agent) : '', moveToEdge: where === 'edge' && !!(exIdr || exOs),
      hidden, binds, edgeBindKeep,
    };
    if (binds) { summary.needOwner += 1; warn('needs-owner'); }
    if (where === 'edge') summary.edge += 1; else summary.central += 1;
    done();
  }
  // 항목을 내준 행 — 그 항목을 쓸 행이 거부됐으면 함께 거부한다(거부한 행에 내준 행까지 이어서 — 행마다 한 번이라 5,000행이 이어져도 선형이다)
  const at = new Map(yielded.length ? out.map((r) => [r.line, r]) : []); const givers = new Map();
  for (const g of yielded) for (const { line } of g.to) givers.set(line, [...(givers.get(line) || []), g.res]);
  const lines = [...givers.keys()];
  for (const line of lines) if (at.get(line)?.action === 'reject') for (const r of givers.get(line) || []) {   // 돌면서 더한 줄도 돈다
    if (r.action === 'reject') continue;
    summary[r.action] -= 1; summary.reject += 1; if (r.warnings.length) summary.warn -= 1; if (r.plan.binds) summary.needOwner -= 1; summary[r.plan.where === 'edge' ? 'edge' : 'central'] -= 1;
    delete r.plan; Object.assign(r, { action: 'reject', code: 'existing-taken', reason: `${ROW_CODE['existing-taken']} (${line}행)`, changes: [] }); lines.push(r.line);
  }
  // 남은 행은 그 등록을 내주고 새 등록이 된다고 말한다. 적용(onboardRun)은 그 등록을 쓸 행을 넣지 않으면 이 행도 넣지 않는다(gaveTo)
  for (const { res: r, to } of yielded) {
    if (r.action === 'reject') continue;
    r.plan.gaveTo = [...new Set(to.map((x) => x.line))];
    const what = to.some((x) => x.byTag) ? '그 행은 서비스 태그로 찾았습니다 — 이 행이 그 서버면 그 행의 service_tag 를 확인하세요.' : '같은 서버의 주소를 옮긴 것이면 이 행만 먼저 올려 적용한 뒤 나머지를 올리세요.';
    r.warnings.push({ code: 'existing-yielded', text: `${WARN['existing-yielded']} ${what} (${to.map((x) => `${x.kind} ${x.line}행`).join(' · ')})` });   // 새 등록에는 늘 다른 경고(묶음 · 인증)가 있어 경고 합계는 그대로다
  }
  return { rows: out, summary };
}

/**
 * 엣지 배포 행(비밀 없음 — 공통 계정 · 키는 **이름**으로만. 엣지가 자기 저장소에서 같은 이름을 찾는다). 중앙 저장 · 엣지 적용이 같은 꼴을 쓴다.
 */
export function edgeRowFromPlan(p = {}, agent = '') {
  return {
    name: t(p.name).slice(0, 128), agent: lc(agent).slice(0, 64), corp: t(p.vc).slice(0, 128), serviceTag: t(p.tag).slice(0, 64),
    idracHost: t(p.idracHost).slice(0, 253), idracCred: t(p.idracCred).slice(0, 64),
    osHost: t(p.osHost).slice(0, 253), osPort: Number(p.osPort) || 22, osCred: t(p.osCred).slice(0, 64), osUser: t(p.osUser).slice(0, 128), osKey: t(p.osKey).slice(0, 64),
    mounts: (Array.isArray(p.mounts) ? p.mounts : []).slice(0, 64).map((m) => t(m).slice(0, 256)),
    enabled: p.enabled !== false, note: t(p.note).slice(0, 500), cls: t(p.cls), apps: (Array.isArray(p.apps) ? p.apps : []).slice(0, 16).map((x) => t(x).slice(0, 32)), role: t(p.role),
    // r3(R-N1): 중앙이 이 행의 묶음을 승인했는가(설정 소유자 + OTP 를 통과한 적용이 세운다 — 엄격한 true 만). 엣지 적용은 이 값이 true 인 행만 묶는다.
    bindOk: p.bindOk === true,
  };
}
const EDGE_ROW_KEYS = ['corp', 'serviceTag', 'idracHost', 'idracCred', 'osHost', 'osPort', 'osCred', 'osUser', 'osKey', 'mounts', 'enabled', 'note', 'cls', 'apps', 'role'];
export function edgeRowDiffers(a = {}, b = {}) { return EDGE_ROW_KEYS.some((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)); }
/** 엣지 배포 행에서 '비밀을 주소에 묶는' 칸(주소 · 공통 계정 · 키 이름). bindOk(중앙 승인)는 이 칸이 그대로일 때만 잇는다. */
const EDGE_BIND_KEYS = ['idracHost', 'idracCred', 'osHost', 'osPort', 'osCred', 'osUser', 'osKey'];

/**
 * 적용 계획(plan.os) → 등록부 쓰기 본문의 주소 · 참조 칸. applyOnboard 와 분석의 사후 판정이 **같은 본문**을 쓴다(choke point 와 같은 입력).
 * keepCred = 참조 칸을 주지 않는다(등록부가 같은 주소면 기존 유지 · 주소가 바뀌면 버린다).
 */
export function osWriteOf(planOs = {}, ex = null) {
  return {
    host: planOs.host, port: planOs.port, username: planOs.username || ex?.username || 'root',
    ...(planOs.keepCred ? {} : { keyRef: planOs.keyRef || '', credRef: planOs.credRef || '', osAuth: planOs.osAuth || '' }),
  };
}

/**
 * 계정 · 키를 **찾기 전** 묶음 판정(이름 토큰 · bindRule.bindDecision). 토큰은 적용 계획(plan.os)과 같은 규칙으로 '이 행이 쓰게 될 참조' 를 만든다:
 *  · os_cred 가 공통 계정 → 그 이름 · 다른 값(개별 등) → 없음 · **빈칸 + os_key 있음 → 기존 공통 계정을 잇는다**(R-N1) · 둘 다 빈칸 → 칸을 주지 않음.
 *  · 엣지 배포 행은 엣지 쪽 기존 항목을 중앙이 모른다 — '잇는' 행은 늘 묶음으로 본다(엣지에서 무엇이 이어질지 모르므로 소유자 승인 · bindOk 로만 간다).
 */
function bindNameDecision(o) {
  const { remote, agent, exOs, exIdr, exEdge: exEdge0, osHost, osPort, idracHost, osCredRaw, osKeyRaw, idracCredRaw, usesOsAcc, usesKey, usesIdracAcc, nameOfAcc, nameOfKey, idrCopyName } = o;
  const keyPw = lc(osKeyRaw) === 'password';
  const exEdge = exEdge0 && lc(exEdge0.agent) === lc(agent) ? exEdge0 : null;   // 다른 엣지의 행은 이 엣지에겐 새 항목
  const indivUser = (/^(개별|individual|user)\s*:\s*(.+)$/i.exec(osCredRaw)?.[2] || '').trim().slice(0, 128);
  const refTok = (id, nameOf) => (id ? (lc(nameOf(id)) || `#${id}`) : '');
  let exTok = null; let exUser = 'root';
  if (remote) {
    if (exEdge && t(exEdge.osHost)) {
      const k = lc(exEdge.osKey);
      exUser = t(exEdge.osUser) || (exEdge.osCred ? `\u0001${lc(exEdge.osCred)}` : 'root');
      exTok = { addr: addrKey(hostKeyOf(exEdge.osHost), exEdge.osPort, exUser), cred: lc(exEdge.osCred), key: k === 'password' ? '' : k, osAuth: k === 'password' ? 'password' : '' };
    }
  } else if (exOs) {
    exUser = t(exOs.username) || 'root';
    exTok = { addr: addrKey(hostKeyOf(exOs.host), exOs.port, exUser), cred: refTok(exOs.credRef, nameOfAcc), key: refTok(exOs.keyRef, nameOfKey), osAuth: exOs.osAuth === 'password' ? 'password' : '' };
  }
  let osBinds = false;
  if (osHost) {
    const accTok = usesOsAcc ? lc(osCredRaw) : '';
    const user = indivUser || (usesOsAcc ? (exTok && exTok.cred === accTok ? exUser : `\u0001${accTok}`) : exUser);
    const carry = remote ? '\u0001carry' : (exTok?.cred || '');
    const next = {
      addr: addrKey(hostKeyOf(osHost), osPort, user),
      cred: usesOsAcc ? accTok : (osCredRaw ? '' : (osKeyRaw ? carry : undefined)),
      key: usesKey ? lc(osKeyRaw) : (keyPw || osCredRaw ? '' : undefined),
      osAuth: osKeyRaw ? (keyPw ? 'password' : '') : (osCredRaw ? '' : undefined),
    };
    osBinds = bindDecision(exTok, next).binds;
  }
  let idrBinds = false;
  if (idracHost) {
    const ex = remote ? (exEdge && t(exEdge.idracHost) ? { addr: hostKeyOf(exEdge.idracHost), cred: lc(exEdge.idracCred) } : null)
      : (exIdr ? { addr: hostKeyOf(exIdr.host), cred: lc(idrCopyName(exIdr.id)) } : null);
    idrBinds = bindDecision(ex, { addr: hostKeyOf(idracHost), cred: usesIdracAcc ? lc(idracCredRaw) : (idracCredRaw ? '' : undefined) }).binds;
  }
  return osBinds || idrBinds;
}

/** 판정 서명 — 분석과 적용 사이에 등록부 · 키 · 범위가 바뀌었는지(적용은 같은 파일을 다시 분석해 이 값이 같을 때만). */
export function analysisSig(rows = [], regGen = '') {
  const parts = rows.map((r) => `${r.line}|${r.action}|${r.code}|${r.via}|${r.agent}|${r.corp}|${(r.changes || []).join(',')}|${r.key}|${r.cred}|${(r.warnings || []).map((w) => w.code).join(',')}|${r.plan?.hidden ? 'h' : ''}`);
  // 반증 F12: 등록부 세대(mtime · 크기)도 넣는다 — 분석과 적용 사이에 다른 쓰기가 끼면 판정이 같아 보여도 409.
  return `${rows.length}-${crypto.createHash('sha256').update(parts.join('\n')).update(`\n#${String(regGen)}`).digest('hex').slice(0, 24)}`;
}

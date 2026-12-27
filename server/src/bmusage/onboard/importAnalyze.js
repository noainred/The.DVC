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
import { accessMoved } from '../../util/secretCarry.js';
import { makeRowIdentity, waitCycles, portOfSpot } from './rowIdentity.js';
import { deviceTagOf } from '../commonTag.js';
import { canonIdracForm, spotOf, savedCarryKey, idracEndpointMoves } from '../../idrac/hostForm.js';   // 66회차 R66W-2: iDRAC 주소 꼴 하나(순수 모듈)

const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();
const INDIVIDUAL = new Set(['개별', 'individual']);
const VIA = ['edge', 'central', 'auto'];
const CLASSES = ['baremetal', 'virtualization', 'exclude'];
const TRUE = ['true', '1', 'y', 'yes', 'on', '켬', '사용', 'o'];
const FALSE = ['false', '0', 'n', 'no', 'off', '끔', '미사용', 'x', '비활성'];
/** 비밀 판정에서 빼는 칸(주소 · 포트 · 열거 값) — 오탐이 생기지 않는 칸. 나머지 칸은 전부 본다. */
const SECRET_SCAN_SKIP = new Set(['os_port', 'enabled', 'collect_via', 'class']);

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
  // 69회차 R69W-1: 중앙에 저장된 비밀번호는 엣지로 보내지 않는다 — 계정 칸이 빈 이동 행은 엣지가 거부하므로(새 항목) 중앙이 적용 전에 같은 까닭으로 거절한다.
  'edge-move-cred': '중앙 서버를 엣지로 옮기려면 계정 칸에 공통 계정 이름이 필요합니다 — 중앙에 저장된 비밀번호는 엣지로 보내지 않아, 비우면 엣지가 이 행을 거부합니다. 그대로 중앙에서 수집하려면 collect_via 를 central 로 적으세요.',
  'idrac-cred-required': '새 iDRAC 등록에는 idrac_cred(iDRAC 공통 계정 이름)가 필요합니다 — 이 서버만 쓰는 계정이면 ‘법인 공통 계정’ 에 그 계정을 따로 만들어 그 이름을 적으세요.',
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
  // 70회차 R70W-6: 엣지 포탈은 코드의 문구만 보인다 — 같은 서버인데 '서로 다른 서버' 라고 말하지 않게 따로 둔다
  'existing-not-deployed': '이 엣지에 이미 있는 등록입니다(중앙 배포가 만들지 않은 항목이라 바꾸지 않습니다) — 엣지에서 그 등록의 법인을 이 엣지의 수집 법인으로 맞추거나 지우면 배포가 받습니다.',
  // 72회차 R72L-1: 배포 목록은 이름으로 서버를 구분한다 — 다른 법인의 같은 이름을 올리면 앞 법인의 서버가 배포에서 빠졌다(그 엣지가 등록을 지웠다)
  'edge-name-taken': '엣지로 배포하는 서버는 이름으로 구분합니다 — 다른 서버가 이 이름을 이미 쓰고 있습니다. name 을 다르게 적으세요(같은 서버면 지금 배포한 주소에 service_tag 를 적어 먼저 올린 뒤 주소를 바꾸거나, 앞 배포에서 먼저 빼세요).',
  // 72회차 R72L-7: 예전에는 분석이 말하지 않아 적용이 배포 목록을 쓴 뒤에 멈췄다
  'os-full': 'OS 계정 등록부의 등록 상한을 넘는 행입니다(중앙 · 이 노드가 직접 수집하는 서버 기준).',
  'os-invalid': 'OS 주소 · 포트 · 계정 · 마운트 중 저장할 수 없는 값이 있습니다.',
  'idrac-invalid': 'iDRAC 주소 · 계정 중 저장할 수 없는 값이 있습니다.',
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
  'address-moved': '주소가 바뀌어 저장된 비밀번호 · 키 참조를 잇지 않습니다(이 행이 고른 키 · 계정만 씁니다).',
  // 71회차 R71W-1: os_cred 를 비우고 os_key 만 적은 행은 지금 공통 계정을 잇는다(새 주소에도 — 그래서 묶음이다). 예전에는 '비밀번호는 서버 설정에서' · '잇지 않습니다' 라고 해 놓고 공통 비밀번호를 새 주소에 묶었다
  'os-acc-kept': 'os_cred 가 비어 지금 쓰는 공통 계정을 그대로 씁니다(인증은 os_key 에 적은 대로).',
  'os-acc-moved': 'os_cred 가 비어 지금 쓰는 공통 계정을 새 접속처에도 그대로 씁니다 — os_key 가 password 면 그 계정의 비밀번호가 새 접속처로 갑니다(따로 저장한 비밀번호는 잇지 않습니다). 잇지 않으려면 os_cred 에 다른 계정이나 ‘개별:계정명’ 을 적으세요.',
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
  // 69회차 R69W-1: 중앙 항목은 엣지가 받아들인 뒤에만 지운다(moveHold.js)
  'cells-unused': '주소가 빈 쪽(iDRAC · OS)의 등록은 그대로 둡니다 — 이 칸에 적은 값은 쓰지 않았습니다(바꾸려면 그 쪽 주소도 적으세요):',
  'edge-enabled-mixed': '이 서버의 iDRAC · OS 등록 중 하나만 켜져 있습니다 — 엣지 배포는 서버마다 한 값이라 둘 다 켠 채로 보냅니다(끄려면 enabled 칸에 false).',
  'renames': '이미 등록된 서버의 이름을 바꿉니다(다른 서버면 적용하지 말고 앞 서버의 등록을 먼저 정리하세요):',
  'corp-moves': '다른 법인에 등록된 서버를 이 법인으로 옮깁니다(다른 서버면 적용하지 말고 service_tag 를 적거나 이름을 다르게 하세요). 지금 법인:',
  'pair-unsure': '앞 이름의 OS 등록이 이 서버의 것인지 모릅니다(그 이름의 iDRAC 이 이 법인에 둘 이상이거나, 스캔이 읽은 호스트명만 같습니다) — 그대로 둡니다(이 서버의 것이면 지금 등록된 OS 주소를 적으세요):',
  'pair-left': '이 서버의 다른 쪽 등록은 앞 이름 · 법인 그대로 남습니다(이름이나 법인이 다르면 다른 서버로 봅니다) — 함께 바꾸려면 그 쪽 주소도 적으세요:',
  'edge-move': '중앙 등록은 빼서 보관합니다 — 엣지가 이 배포를 거부 0건으로 반영하면 지우고, 거부가 있으면 지우지 않습니다(엣지 배포 목록에서 확인 · 배포에서 빼면 중앙 등록으로 되살립니다). 중앙에 저장된 비밀번호는 엣지로 보내지 않습니다.',
  // 70회차 R70M-3: 사설 주소는 법인끼리 겹친다 — 다른 법인의 같은 주소는 다른 서버로 본다(예전에는 그 등록을 이 서버로 바꿔 앞 서버가 사라졌다)
  'scan-left': '스캔이 이 서버를 따로 등록해 둔 항목이 있습니다 — 이 행은 이 서버의 등록만 고치고, 스캔이 만든 등록은 그대로 남습니다. 필요 없으면 지우세요:',
  'scan-left-edge': '이 iDRAC 주소의 다른 등록이 중앙에 남습니다(주기 스캔이 만든 등록이거나 같은 서버를 두 번 등록한 것입니다) — 중앙과 엣지가 같은 iDRAC 을 함께 엽니다. 필요 없으면 지우세요:',
  'scan-other-tag': '이 iDRAC 주소에서 스캔이 읽은 서비스 태그가 이 행의 태그와 다릅니다 — 스캔이 만든 등록을 이 서버의 것으로 바꿉니다. 다른 장비면 적용하지 말고 주소를 확인하세요. 스캔이 읽은 태그:',
  'addr-other-corp': '같은 주소가 다른 법인의 서버로도 등록되어 있습니다(사설 주소는 법인끼리 겹칠 수 있습니다) — 그 등록은 바꾸지 않습니다. 같은 서버면(이름 · 법인을 함께 바꾼 것이면) 앞 등록을 지우세요:',
  // 72회차 R72L-1: 이름도 법인끼리 겹친다(‘db01’)
  'name-other-corp': '같은 이름의 서버가 다른 법인에도 등록되어 있습니다 — 다른 서버로 보고 그 등록은 바꾸지 않습니다. 같은 서버를 이 법인으로 옮기는 것이면 service_tag 나 지금 주소를 함께 적거나, 앞 등록을 지우세요:',
  'os-port-other': 'os_port 가 비어 22 로 등록합니다 — 같은 OS 주소가 다른 포트로 이미 등록되어 있습니다. 같은 서버면 그 포트를 적으세요:',
  // 71회차 R71W-3: 중앙은 이 서버의 비밀번호가 공통 계정과 다르다는 것을 안다 — 엣지로 옮기면 그 값은 가지 않고, 엣지가 반영하면 지워진다
  'edge-cred-own': '중앙에 저장된 이 서버의 iDRAC 비밀번호는 공통 계정과 다릅니다(이 서버만 따로 바꾼 값). 엣지는 자기 저장소의 같은 이름 계정 비밀번호로 등록하므로 장비와 맞지 않을 수 있습니다 — 옮기기 전에 이 서버의 비밀번호를 확인해 두고, 엣지에서 수집이 인증 실패면 그 엣지 포탈의 ‘법인 공통 계정’ 에 이 서버의 계정을 따로 만들고 CSV 의 idrac_cred 로 고르세요.',
  'edge-names': '공통 계정 · 키 이름은 엣지가 자기 저장소에서 찾습니다(중앙은 이름 꼴만 확인 — 키는 법인 밖으로 나가지 않음).',
  'idrac-cred-kept': 'idrac_cred 가 비어 기존 iDRAC 계정을 그대로 둡니다.',
  'idrac-cred-own': '저장된 iDRAC 비밀번호가 공통 계정의 지금 값과 다릅니다 — 이 서버만 따로 바꾼 값(비밀번호 일괄 변경 · 직접 수정)으로 보고 그대로 둡니다. 공통 계정 값으로 되돌리려면 이 서버의 iDRAC 비밀번호를 직접 고치거나, 공통 계정에 같은 비밀번호를 다시 저장한 뒤 적용하세요(그 계정을 쓰는 서버 전부에 다시 복사됩니다).',
  // 72회차 R72L-5: 접속처가 바뀌면 따로 바꾼 값은 잇지 않는다(규칙) — 예전에는 말없이 공통 계정의 비밀번호로 바꿨다
  'idrac-cred-own-moved': '이 서버만 따로 바꾼 iDRAC 비밀번호는 새 주소로 잇지 않습니다(접속처가 바뀌면 비밀을 넘기지 않습니다) — 공통 계정의 비밀번호를 저장합니다. 장비의 비밀번호가 그것과 다르면 ‘법인 공통 계정’ 에 이 서버의 계정을 따로 만들어 그 이름을 idrac_cred 에 적으세요.',
  'idrac-cred-owner': '저장된 iDRAC 계정 · 비밀번호를 그대로 둡니다 — 공통 계정의 비밀번호를 다시 복사하는 것은 설정 소유자만 할 수 있습니다.',
  // 68회차 R68W-2: 주소가 바뀌면(등록부와 같은 판정 — 스킴 · 포트 · 이름) 저장 비밀번호를 잇지 않는다 — '그대로 둡니다' 대신 이 경고(적용 결과에도 버린 수가 실린다).
  'idrac-cred-dropped': 'iDRAC 주소가 바뀌어 저장된 iDRAC 비밀번호를 잇지 않습니다(접속처가 바뀌면 비밀을 넘기지 않습니다) — idrac_cred 에 공통 계정 이름을 적어 주세요(그 전까지 iDRAC 수집이 멈춥니다).',
  // 70회차 R70W-7: 공통 계정을 골랐지만 소유자가 아니라 복사하지 않은 행이 접속처까지 옮긴 때 — '그대로 둡니다' 와 '잇지 않습니다' 가 함께 붙었다
  'idrac-cred-dropped-owner': 'iDRAC 주소가 바뀌어 저장된 iDRAC 비밀번호를 잇지 않습니다(접속처가 바뀌면 비밀을 넘기지 않습니다) — 공통 계정의 비밀번호를 다시 복사하는 것은 설정 소유자만 할 수 있습니다. 소유자가 이 행을 올려 주세요(그 전까지 iDRAC 수집이 멈춥니다).',
  'os-cred-kept': 'os_cred 가 비어 기존 OS 계정을 그대로 둡니다.',
  // 69회차 R69W-2: 68회차 R68W-2 의 OS 쪽 — 접속처(주소 · 포트 · 계정)가 바뀌면 등록부가 저장 비밀번호 · 키 · 공통 계정 참조를 버리는데 분석은 '그대로 둡니다' 라고 했다.
  'os-cred-dropped': 'OS 접속처(주소 · 포트 · 계정)가 바뀌어 저장된 비밀번호 · SSH 키 · 공통 계정 지정을 잇지 않습니다(접속처가 바뀌면 비밀을 넘기지 않습니다) — os_cred 로 공통 계정을, 또는 os_key 로 키를 골라 주세요(그 전까지 OS 수집이 멈춥니다).',
  // 4회차 점검 D1(메인 결정 — 기능 제한은 의도일 수 있어 거부가 아니라 경고): 연결 시험은 허용 기능을 보지 않아 통과한다.
  'key-feature': 'SSH 키의 ‘쓸 수 있는 기능’ 에 없는 수집은 이 키로 접속하지 않습니다(연결 시험은 이 제한을 보지 않아 통과합니다) — 의도한 제한이 아니면 설정 › 보안 › 서버 접속(SSH · Windows) › 키 폴더에서 기능을 넓히세요.',
});

const boolOf = (v) => { const s = lc(v); if (!s) return null; if (TRUE.includes(s)) return true; if (FALSE.includes(s)) return false; return undefined; };
const listOf = (v) => t(v).split(/[;,\n]/).map((x) => x.trim()).filter(Boolean);
/** 끝 '/' 들을 선형으로 뗀다(감사 L-10 — 앵커 끝 무제한 반복 정규식 금지). */
const trimSlashes = (x) => { let e = x.length; while (e > 0 && x.charCodeAt(e - 1) === 47) e -= 1; return x.slice(0, e); };
const hostKeyOf = (h) => trimSlashes(lc(h).slice(0, 300).replace(/^[a-z][a-z0-9+.-]*:\/\//, '')).replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
/**
 * iDRAC 주소 키 — 등록부가 저장하는 꼴(`idrac/hostForm.js` — 등록 · 연결 시험과 같은 꼴 · 67회차부터 판정 없는 `canonIdracForm`)에서 만든다.
 *   66회차 R66W-2(W 재현 · 65회차가 만든 어긋남): `hostKeyOf` 만 쓰면 'https:\\x' · 'Https:/x' · 'https:///x' 가 이미 등록된 'https://x' 와 다른 주소로 보여
 *   '신규' 가 되고 적용하면 같은 host 항목이 둘 생겼다(파일 안 중복 · 묶음 판정도 같은 어긋남). 거절되는 꼴도 그 꼴의 키(입력 판정 `idracIssue` 가 따로 거절한다).
 *   길이는 등록부 상한(2,048)으로 먼저 자른다(`testHostKey` 와 같다).
 */
// 67회차 R67L-1(L 재현 · 66회차가 만든 것): 색인은 분석 요청마다 등록부 전 항목의 키를 만든다 — 판정까지 하는 `canonIdracHost`(URL · 정규화 두 읽기)를 쓰면
//   긴 비 ASCII 주소 5천 개에서 요청 하나가 이벤트 루프를 약 20초 막았다(65 판 1~1.5초). 키는 꼴만(`canonIdracForm` — 같은 host) — 입력 행의 판정은 등록 입력 판정이 따로 한다.
const idracKeyOf = (h) => hostKeyOf(canonIdracForm(t(h).slice(0, 2048)).host);
const spotKeyOf = (h) => spotOf(canonIdracForm(t(h).slice(0, 2048)).host);   // 접속처(포트까지)도 저장되는 꼴에서 — 스킴을 겹쳐 적은 칸이 등록과 다른 곳으로 읽혔다(77회차)
const idracAtOf = (h) => (t(h) ? `${idracKeyOf(h)}|${portOfSpot(spotKeyOf(h))}` : '');   // 주소 + 포트 — 포트로만 갈리는 iDRAC(NAT)은 다른 장비다(rowIdentity 규칙 8). 파일 안 중복 · 배포 목록 · 옮겨 갈 법인의 같은 주소가 모두 이것으로 견준다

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
 * @param {object[]} ctx.idracRegistry  iDRAC 등록부 원본(비밀은 보지 않는다 — 존재 · 대조만)
 * @param {object[]} ctx.osRegistry     OS 등록부 원본
 * @param {number} [ctx.osCap]          OS 등록 상한(대) — 없으면 보지 않는다
 * @param {object[]} [ctx.edgeRows]     중앙 엣지 배포 목록의 현재 행(경로 변경 판정)
 * @param {(kind:'os'|'idrac', name:string)=>object|null} ctx.accountByName
 * @param {(name:string)=>object|null} ctx.keyByName
 * @param {(body:object)=>string|null} ctx.osIssue    bmServerInputIssue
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
  const pushTo = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
  // 범위 계정이 볼 수 없는 기존 항목(조회 밖 법인 · 귀속 없음)은 **없는 것과 같은 꼴**로 판정한다(감사 L-1 · 반증 F18 — 존재 오라클 차단).
  //   대신 그 행은 적용 단계에서 막는다(plan.hidden). 전체 범위 계정은 늘 보인다.
  const hiddenEx = (vcOf) => !ctx.fullScope && (!vcOf || !canView(vcOf));
  // 72회차 재설계: 이 행이 어느 서버인가(태그 › 이름 › 주소 · 법인 안에서만 · 등록 하나는 한 행만)는 rowIdentity.js 한 곳
  const edgeRowByName = new Map((Array.isArray(ctx.edgeRows) ? ctx.edgeRows : []).map((r) => [lc(r.name), r]));
  const vcOfCell = (v) => (['미귀속', 'unassigned', '-'].includes(lc(v)) ? '' : resolveCorp(v));   // null = 모르는 법인
  const rowNames = new Set(rows.map((r) => `${lc(r.cells?.name)}|${vcOfCell(r.cells?.corp) ?? '?'}`));
  const inFile = (n, vc) => rowNames.has(`${lc(n)}|${vc}`);
  // 보관(중앙 → 엣지로 옮기는 중): 배포 행이 있으면 옮겨 가는 법인의 서버고, 배포에서 뺐으면(이동 취소) **원래 법인으로 되돌아갈** 서버다 —
  //   74회차 R74M-2: 예전에는 늘 옮겨 가는 법인으로 봐, 되돌아갈 서버와 이름만 같은 새 서버를 그 엣지에 올리면 앞 서버의 보관이 '엣지가 받았다' 로 지워졌다
  const heldAll = (Array.isArray(ctx.edgeHeld) ? ctx.edgeHeld : []).map((h) => (edgeRowByName.has(lc(h.name)) || h.home === undefined ? h : { ...h, corp: h.home }));
  /** 이름이 같은 배포 행 · 제거 대기 · 보관을 어느 서버인지 볼 때의 꼴(rowIdentity 규칙 12) — 주소는 등록부가 저장하는 꼴로. */
  const ownOf = (x) => (x ? { name: x.name, corp: t(x.corp), serviceTag: x.serviceTag, idracHost: t(x.idracHost) ? canonIdracForm(t(x.idracHost).slice(0, 2048)).host : '', osHost: x.osHost, osPort: x.osPort, held: x.home !== undefined } : null);
  const elsewhere = ctx.isEdge ? [] : [...(Array.isArray(ctx.edgeRows) ? ctx.edgeRows : []), ...heldAll.filter((h) => !edgeRowByName.has(lc(h.name)))].filter((x) => t(x.idracHost)).map((x) => ({ name: x.name, vcenterId: t(x.corp), serviceTag: t(x.serviceTag), host: x.idracHost }));
  const ID = makeRowIdentity({ idr, osr, elsewhere, isEdge: ctx.isEdge === true, idracKeyOf, hostKeyOf, inFile, hiddenEntry: (e) => hiddenEx(t(e.vcenterId)), canUse: typeof ctx.canUpdateExisting === 'function' ? ctx.canUpdateExisting : null });
  const sameCorp = ID.near;
  // 69회차 R69M-1: 이름이 다른 배포 행 · 옮기는 중인 중앙 항목(보관)과 태그 · 주소가 겹치는지 — 등록부 두 곳처럼 본다(예전에는 이름만 봐서 이름을 바꿔 다시 올리면 같은 서버를 두 행이 가졌다)
  const edgeBy = { tag: new Map(), idrac: new Map(), os: new Map(), host: new Map() };   // host = OS 주소(포트 없이)
  //   70회차 R70L-7: 배포에서 뺐지만 엣지가 아직 반영하지 않은 행(제거 대기)도 — 그 엣지는 아직 그 서버를 연다
  const pendRows = (Array.isArray(ctx.edgePending) ? ctx.edgePending : []).map((r) => ({ ...r, pending: true }));
  //   72회차 R72L-6: 배포 행이 그 쪽을 담으면 배포 행이 지금 사실이다 — 보관에 남은 옛 주소 · 태그와는 견주지 않는다(같은 파일을 두 번 올리면, 그 옛 주소를 이어받은 다른 서버가 거부됐다)
  const heldByName = new Map(heldAll.map((h) => [lc(h.name), h]));
  const heldNow = heldAll.map((h) => { const d = edgeRowByName.get(lc(h.name)); return d ? { ...h, serviceTag: t(d.serviceTag) ? '' : h.serviceTag, idracHost: t(d.idracHost) ? '' : h.idracHost, osHost: t(d.osHost) ? '' : h.osHost } : h; });
  for (const r of [...heldNow, ...(Array.isArray(ctx.edgeRows) ? ctx.edgeRows : []), ...pendRows]) {
    const add = (m, k) => { if (k) pushTo(m, k, r); };
    add(edgeBy.tag, deviceTagOf(r.serviceTag)); add(edgeBy.idrac, idracAtOf(r.idracHost)); add(edgeBy.os, t(r.osHost) ? `${hostKeyOf(r.osHost)}:${Number(r.osPort) || 22}` : '');
    add(edgeBy.host, t(r.osHost) ? hostKeyOf(r.osHost) : '');
  }
  const seen = { name: new Map(), tag: new Map(), idrac: new Map(), os: new Map() };
  const osKeyOf = (h, p) => `${hostKeyOf(h)}:${Number(p) || 22}`;
  /** 행 하나를 읽어 둔다 — 법인 · (배포 행에서 이은) 칸 · 주소 키 · 어느 서버인가. 판정 전에 전 행을 먼저 본다(등록 하나는 근거가 가장 센 한 행만 고친다). */
  const looks = new Map();
  for (const row of rows) {
    const cells = row.cells || {}; const name = t(cells.name); if (!name) continue;
    const vc = vcOfCell(cells.corp); const unassigned = vc === '';
    const typed = { ik: t(cells.idrac_host) ? idracKeyOf(cells.idrac_host) : '', oh: t(cells.os_host) ? hostKeyOf(cells.os_host) : '' };
    if (vc === null || (unassigned ? !ctx.fullScope : !canView(vc) || !canWrite(vc))) { ID.claimName(row.line, name, typed); continue; }
    // 이 이름의 배포 행(없으면 보관)도 등록 하나로 놓고 어느 서버의 행인지 본다 — 적은 칸만으로(77회차 재설계 · rowIdentity 규칙 12)
    const askOf = (c) => ({ name, vc, tag: t(c.service_tag), ik: t(c.idrac_host) ? idracKeyOf(c.idrac_host) : '', spot: t(c.idrac_host) ? spotKeyOf(c.idrac_host) : '', oh: t(c.os_host) ? hostKeyOf(c.os_host) : '', port: t(c.os_port) ? Number(c.os_port) : null });
    const depRow = ctx.isEdge ? null : edgeRowByName.get(lc(name)) || null; const heldRow = ctx.isEdge || depRow ? null : heldByName.get(lc(name)) || null;
    const typedQ = askOf(cells); const first = ID.of({ ...typedQ, own: ownOf(depRow || heldRow) });
    // 69회차 R69M-1: 이미 배포한 서버의 행 — 빈칸은 지금 배포 행의 값 그대로(중앙 등록 갱신과 같은 뜻). 보이지 않는 행(범위 밖)은 잇지 않는다.
    //   77회차: 적은 칸만으로 엇갈리면(others · box · many) 잇지 않는다 — 이으면 배포 행의 태그 · 주소가 근거가 되어 엇갈림이 사라진다(다른 장비의 태그를 적은 행이 그 배포 행을 덮었다)
    const carry = depRow && first.own === 'mine' && !(first.others.length || first.box.length || first.many) && !hiddenEx(t(depRow.corp)) ? depRow : null;
    const c = carry ? cellsKeepingEdgeRow(cells, carry) : cells; const q = carry ? askOf(c) : typedQ; const who = carry ? ID.of({ ...q, own: ownOf(carry) }) : first;
    /** 이름이 같은 제거 대기 x 가 이 행의 서버인가 — 법인이 같거나, 등록 하나로 놓고 보면 이 행의 것이다(이름 · 사설 주소가 같아도 이 법인에 그 서버의 등록이 따로 있으면 다른 서버다). */
    const same = (x) => { if (sameCorp(t(x.corp), vc)) return true; const r = ID.of({ ...typedQ, own: ownOf(x) }); return r.own !== 'taken' || r.mixed; };
    ID.claim(row.line, who, q);
    looks.set(row, { ...q, c, carry, depRow, heldRow, same, who });
  }
  const waits = new Map();   // 행 → 먼저 반영해야 하는 행
  const out = [];
  const summary = { total: rows.length, new: 0, update: 0, unchanged: 0, reject: 0, warn: 0, edge: 0, central: 0, needOwner: 0 };
  const pendingByName = new Map(); for (const r of Array.isArray(ctx.edgePending) ? ctx.edgePending : []) pushTo(pendingByName, lc(r.name), r);   // 같은 이름이 두 엣지에서 기다릴 수 있다(74회차 R74M-3 — 하나만 봐서, 앞 엣지가 아직 여는 서버를 중앙에도 등록했다)
  // 70회차 R70M-2: iDRAC 항목의 id 는 처음 등록한 태그(없으면 이름)라, 태그 · 이름이 바뀐 항목은 남의 태그를 id 로 갖는다. id 만 같은 것은 같은 서버가 아니다 —
  //   예전에는 그 태그의 서버를 다시 올리면 남의 항목을 덮어썼다(한 대가 '갱신' 으로 사라졌다). 쓰인 id 는 피해 새로 짓는다.
  const idTaken = new Set([...idr.map((e) => t(e.id)), ...heldAll.map((h) => t(h.idracId)).filter(Boolean)]);   // 옮기는 중인 항목의 id 도 쓰는 id 다 — 새 등록이 가져가면 이동을 취소할 때 앞 서버를 되살리지 못한다(R72M-3)
  const freeIdrId = (base) => { let id = base; for (let n = 2; idTaken.has(id); n += 1) id = `${base.slice(0, 120)}-${n}`; idTaken.add(id); return id; };
  const nameOfAcc = typeof ctx.accountNameById === 'function' ? ctx.accountNameById : () => '';
  const nameOfKey = typeof ctx.keyNameById === 'function' ? ctx.keyNameById : () => '';
  const idrCopyName = typeof ctx.idracCopyName === 'function' ? ctx.idracCopyName : () => '';   // 그 iDRAC 항목에 비밀번호 사본을 둔 공통 계정 이름

  for (const row of rows) {
    let c = row.cells || {};
    const f = row.flags || {};
    const res = { line: row.line, name: t(c.name).slice(0, 128), corp: '', corpName: '', via: '', agent: '', action: 'reject', code: '', reason: '', warnings: [], changes: [], idrac: 'none', os: 'none', key: '', cred: '' };
    const reject = (code, extra = '') => { res.action = 'reject'; res.code = code; res.reason = `${ROW_CODE[code] || code}${extra ? ` ${extra}` : ''}`; };
    const warn = (code, extra = '') => res.warnings.push({ code, text: `${WARN[code] || code}${extra ? ` ${extra}` : ''}` });
    out.push(res);
    const done = () => { summary[res.action] += 1; if (res.action !== 'reject' && res.warnings.length) summary.warn += 1; };

    // ① 못 읽은 칸 · 비밀
    if (f.secretCols?.length) { reject('secret-col', `(${f.secretCols.join(', ')})`); done(); continue; }
    const secretCol = Object.keys(c).find((k) => !SECRET_SCAN_SKIP.has(k) && cellLooksSecret(c[k]));
    if (secretCol) { reject('secret-cell', `(${secretCol})`); if (secretCol === 'name') res.name = ''; done(); continue; }
    if (f.merged) { reject('merged'); done(); continue; }
    if (f.noResult?.length) { reject('no-result', `(${f.noResult.join(', ')})`); done(); continue; }
    if (f.cellError?.length) { reject('cell-error', `(${f.cellError.join(', ')})`); done(); continue; }
    if (f.tooLong?.length) { reject('too-long', `(${f.tooLong.join(', ')})`); done(); continue; }
    // ② 필수 · 법인 · 범위
    const name = t(c.name);
    if (!name) { reject('no-name'); done(); continue; }
    if (!t(c.corp)) { reject('no-corp'); done(); continue; }
    const unassigned = ['미귀속', 'unassigned', '-'].includes(lc(c.corp));
    let vc = '';
    if (unassigned) {
      if (!ctx.fullScope) { reject('unassigned-scoped'); done(); continue; }
      warn('unassigned');
    } else {
      vc = resolveCorp(c.corp);
      if (!vc || !canView(vc)) { reject('corp-not-found'); done(); continue; }   // 조회 밖 = 없는 법인과 같은 문구(존재 은닉)
      if (!canWrite(vc)) { reject('corp-forbidden'); done(); continue; }
      res.corp = vc; res.corpName = (corps.find((x) => x.id === vc)?.name) || vc;
    }
    if (!t(c.idrac_host) && !t(c.os_host)) { reject('no-path'); done(); continue; }
    const look = looks.get(row); const { carry, who } = look;
    c = look.c;
    const idracHost = t(c.idrac_host); const osHost = t(c.os_host);
    // ③ 파일 안 중복(먼저 나온 행이 이긴다 — 뒤 행 거부)
    const tag = t(c.service_tag);
    const dupOf = (map, k, code) => { if (!k) return false; const prev = map.get(k); if (prev) { reject(code, `(${prev}행)`); return true; } map.set(k, row.line); return false; };
    // 72회차: 이름은 법인 안에서만 하나다(다른 법인의 'db01' 은 다른 서버) — 배포 목록은 이름으로 구분하므로 둘 다 엣지로 가면 아래에서 거부한다
    const sameName = seen.name.get(lc(name)) || []; const dupName = sameName.find((x) => sameCorp(x.vc, vc));
    if (dupName) { reject('dup-name', `(${dupName.line}행)`); done(); continue; }
    const seenName = { line: row.line, vc, edge: false }; pushTo(seen.name, lc(name), seenName);
    if (dupOf(seen.tag, deviceTagOf(tag), 'dup-tag')) { done(); continue; }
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
    // 파일 안 같은 주소 — 같은 법인이거나 같은 엣지일 때만 같은 서버다(R70M-3 · 등록부 · 배포 행 대조와 같은 규칙. 예전에는 두 법인의 같은 사설 주소를 한 파일로 올릴 수 없었다)
    const dupAddr = (map, k, code) => {
      if (!k) return false;
      const prev = (map.get(k) || []).find((x) => sameCorp(x.vc, vc) || (agent && x.agent === lc(agent)));
      if (prev) { reject(code, `(${prev.line}행)`); return true; }
      pushTo(map, k, { line: row.line, vc, agent: lc(agent) }); return false;
    };
    if (dupAddr(seen.idrac, idracAtOf(idracHost), 'dup-idrac')) { done(); continue; }
    // 71회차: 파일 안 중복은 등록부 대조보다 먼저 센다(포트를 적은 행) — 등록부와 엇갈려 거부된 행이 세지지 않아, 같은 파일을 두 번째 올리면 앞서 받은 행이 dup-os 로 거부됐다
    const portTyped = !!t(c.os_port);
    if (osHost && portTyped && dupAddr(seen.os, `${hostKeyOf(osHost)}:${Number(c.os_port)}`, 'dup-os')) { done(); continue; }
    // ⑤ 기존 항목 대조(서로 다른 서버를 가리키면 거부). 보이지 않는 항목(범위 밖)은 대조에서 빼고 hidden 으로 적용 단계에서 막는다.
    //   어느 등록을 고치는지는 rowIdentity.js 가 정했다(who) — 여기서는 진 행 · 겹침 · 가려내지 못한 것을 말한다.
    let hidden = who.hidden;
    const { exIdr, exOs, mate, osPrev, osNow, osHere, osPort } = who; const useI = idracHost ? exIdr : null; const useO = osHost ? exOs : null;   // 이 행이 실제로 고치는 등록 — 주소를 적지 않은 쪽은 이름이 같아도 건드리지 않는다
    const ik = look.ik; const ok = osHost ? `${look.oh}:${osPort}` : '';
    if (!portTyped && dupAddr(seen.os, ok, 'dup-os')) { done(); continue; }
    if (osHost && !t(c.os_port) && !osNow && !ctx.isEdge) {
      const there = [...osHere.map((e) => ({ name: t(e.name), port: Number(e.port) || 22 })), ...(edgeBy.host.get(hostKeyOf(osHost)) || []).filter((r) => !hiddenEx(t(r.corp)) && (sameCorp(t(r.corp), vc) || (where === 'edge' && lc(r.agent) === lc(agent)))).map((r) => ({ name: t(r.name), port: Number(r.osPort) || 22 }))];
      if (there.length && !there.some((x) => x.port === 22)) warn('os-port-other', [...new Set(there.map((x) => `${x.name}(${x.port})`))].slice(0, 5).join(' · '));
    }
    // 71회차 R71W-2(70회차 R70M-3 이 만든 것): 법인을 옮기는 행이 옮겨 갈 법인의 같은 주소 서버와 겹치면 — 이름이 같은 항목이 먼저라 겹침이 보이지 않아, 한 법인에 같은 장비 주소 둘이 말없이 생겼다
    const { hit, own } = who;   // hit = 고른 것(배포 행이면 dep — 고칠 중앙 등록은 없다)
    const twin = [idracHost && hit.idrac ? ['idrac', hit.idrac, ID.idracAt(ik, look.spot), 'iDRAC'] : null, osHost && hit.os ? ['os', hit.os, ID.osAt(ok), 'OS'] : null].filter(Boolean)
      .map(([part, ex, l, what]) => ({ part, what, e: vc && t(ex.vcenterId) !== vc ? l.find((e) => e !== ex && t(e.vcenterId) === vc) : null })).find((x) => x.e);
    //   ① 이 파일의 다른 행이 그 등록을 고친다(이름 · 주소를 비운다) — 그 행을 반영한 뒤 다시 올리면 된다(R70M-1 · R72L-3 · 4)
    const by = [...who.box, ...who.others.filter((o) => !o.mate), ...(twin ? [twin] : [])].map((o) => ID.takenBy(o.part, o.e, row.line)).find(Boolean)
      || (ik && exIdr && ID.takenBy('idrac', exIdr, row.line)) || (ok && exOs && !who.viaMate && ID.takenBy('os', exOs, row.line)) || 0;
    if (by) { waits.set(row.line, by); reject('existing-conflict', `(${by}행이 고치는 항목 — 그 행을 반영한 뒤 이 행을 다시 올리세요)`); done(); continue; }
    // 이름이 같은 배포 행 · 제거 대기 · 보관이 이 행의 서버인가(rowIdentity 규칙 6 · 12). 반증 F17 · 감사 L-2: 범위 대조(행의 법인)도 한다 · F14: 배포에서 뺐지만 엣지가 아직 반영하지 않은 행(제거 대기)도 겹친다.
    //   72회차 R72L-1: 이름만 같은 다른 서버면(foreign · heldOther) 이 행의 배포 행이 아니다 — 배포 목록 · 보관은 이름으로 구분하므로 엣지로는 둘 다 담을 수 없다. 중앙 행은 법인까지만 본다(같은 법인의 배포 행은 edge-to-central 이 막는다)
    const { depRow, heldRow } = look;
    // 이 중앙 행이 처음 여는 접속처에서 스캔이 읽은 장비(태그를 적지 않은 행만) — 배포한 그 장비면 이름만 같은 다른 서버가 아니다(중앙과 엣지가 한 장비를 함께 연다)
    const read = new Set(where === 'edge' || ctx.isEdge || !ik || deviceTagOf(tag) || (exIdr && t(exIdr.vcenterId) && idracAtOf(exIdr.host) === idracAtOf(idracHost)) ? [] : ID.idracAt(ik, look.spot).filter((e) => !t(e.vcenterId) && !hiddenEx('')).map((e) => deviceTagOf(e.serviceTag)).filter(Boolean));
    const isRead = (x) => !!x && read.has(deviceTagOf(x.serviceTag));
    const foreign = depRow && own === 'taken' && !isRead(depRow) && (where === 'edge' || !(sameCorp(t(depRow.corp), vc) || who.mixed)) ? depRow : null;
    // 되돌아갈 보관을 이어받는 엣지 행은 그 서버의 것이어야 한다(엣지가 반영하면 보관한 등록 · 비밀번호가 지워진다) — 다른 법인의 행은 태그가 같을 때만(이름 · 사설 주소는 법인끼리 겹친다)
    const heldOther = where === 'edge' && heldRow && (own === 'taken' || !(sameCorp(t(heldRow.corp), vc) || (!!deviceTagOf(tag) && deviceTagOf(tag) === deviceTagOf(heldRow.serviceTag)))) ? heldRow : null;
    const exEdge0 = foreign ? null : depRow; const exEdge = exEdge0 && hiddenEx(t(exEdge0.corp)) ? ((hidden = true), null) : exEdge0;
    // 74회차 R74M-3: 배포에서 뺐고(이동 취소) 아직 되살아나지 않은 보관도 — 그 서버를 새로 등록하면 보관한 등록(서버별로 바꾼 비밀번호)이 '이미 등록됨' 으로 버려진다. 태그가 다르면 이름만 같은 다른 서버다(R73L-2).
    //   77회차: 쪽마다 본다 — 한쪽을 중앙에 두고 있어도, 보관이 담은 다른 쪽을 새로 등록하면 그쪽이 버려진다(예전에는 두 쪽 다 새것일 때만 막았다)
    const again = !!heldRow && ((!exIdr && !exOs) || (!!idracHost && !exIdr && !!t(heldRow.idracHost)) || (!!osHost && !exOs && !!t(heldRow.osHost)));
    const heldBack = where !== 'edge' && again && (own !== 'taken' || isRead(heldRow)) && !(deviceTagOf(tag) && deviceTagOf(heldRow.serviceTag) && deviceTagOf(tag) !== deviceTagOf(heldRow.serviceTag)) ? heldRow : null;
    const pend0 = (pendingByName.get(lc(name)) || []).find((x) => look.same(x) || isRead(x)) || heldBack; const pend = pend0 && hiddenEx(t(pend0.corp)) ? ((hidden = true), null) : pend0;
    const toCentral = where !== 'edge' && !!(exEdge || pend);   // 엣지가 여는 서버의 중앙 행 — 아래에서 거부한다(겹침보다 이것이 먼저 풀어야 할 까닭이다)
    //   ② 비켜 줄 행이 없다 — 사람이 정해야 한다
    const nameOfEx = (e) => `‘${t(e.name)}’`;
    /** 엇갈리는 등록들의 글 — 이름이 같은 것끼리면 주소(표준이 아닌 포트까지) · 미귀속으로 가린다. 배포 행은 등록부에 없다고 말한다. */
    const namesOfEx = (l, part = 'idrac') => {
      const at = l.filter(Boolean).slice(0, 5); const same = new Set(at.map((e) => lc(e.name))).size < at.length;
      const portText = (e) => (part === 'idrac' ? portOfSpot(spotKeyOf(e.host)) : (Number(e.port) || 22) === 22 ? '' : String(e.port)); const where_ = (e) => `${idracKeyOf(e.host)}${portText(e) ? `:${portText(e)}` : ''}${t(e.vcenterId) || !vc ? '' : ' · 미귀속'}`;
      return at.map((e) => `${nameOfEx(e)}${e.dep ? `(${depRow ? '엣지 배포' : '엣지 이동을 취소하는 중'})` : same ? `(${where_(e)})` : ''}`).join(' · ');
    };
    const scanHint = (l) => (vc && l.some((e) => e && !e.dep && !t(e.vcenterId)) ? ' — 미귀속 등록은 스캔이 만든 것일 수 있습니다. 같은 서버면 그 등록을 지우고 다시 올리세요' : '');
    const clash = who.others[0] ? [who.others[0].part === 'idrac' ? hit.idrac : hit.os, ...who.others.filter((o) => o.part === who.others[0].part).map((o) => o.e)] : [];
    const mateBy = ok && exOs && who.viaMate ? ID.takenBy('os', exOs, row.line) : 0;
    const no = who.box[0]?.part === 'idrac' ? (deviceTagOf(tag) ? '(그 iDRAC 주소에 이름 · 서비스 태그가 다른 서버가 등록되어 있습니다 — 바뀐 서버면 앞 서버의 등록을 먼저 지우세요)' : `(그 iDRAC 주소에 서비스 태그가 서로 다른 서버가 둘 이상 등록되어 있어 어느 서버인지 모릅니다(${namesOfEx(who.box.map((x) => x.e))}) — service_tag 를 적거나, 그 자리에 없는 서버의 등록을 먼저 지우세요)`)
      : who.box[0] ? '(그 OS 주소에 이름이 다른 서버가 iDRAC 과 함께 등록되어 있습니다 — 같은 서버면 service_tag 나 지금 iDRAC 주소를 함께 적고, 바뀐 서버면 앞 서버의 등록을 먼저 지우세요)'
        : clash.length ? `(${who.others[0].part === 'idrac' ? 'iDRAC 등록부' : 'OS 계정 등록부'} — ${namesOfEx(clash, who.others[0].part)}${scanHint(clash)})`
          : who.many === 'pair' ? `(이 법인에 이름이 ‘${name}’ 인 iDRAC 이 둘 이상이라 등록된 OS 계정이 어느 서버의 것인지 모릅니다 — 지금 등록된 OS 주소로 적거나, 한쪽의 이름을 바꾼 뒤 다시 올리세요)`
          : who.many ? `(이 법인에 같은 이름의 ${who.many === 'idrac' ? 'iDRAC' : 'OS'} 등록이 둘 이상이라 어느 서버인지 모릅니다 — ${who.many === 'idrac' ? '지금 주소나 service_tag 를 적거나' : '지금 등록된 OS 주소로 적거나(OS 등록은 service_tag 로 가리지 못합니다)'}, 한쪽의 이름을 바꾼 뒤 다시 올리세요)`
            : mateBy ? `(${mateBy}행이 같은 서버 ${nameOfEx(exOs)} 의 OS 등록을 고칩니다 — 같은 서버면 한 행에 적고, 다른 서버면 그 행에 iDRAC 주소도 적으세요)`
              : twin ? `(옮겨 갈 법인에 같은 ${twin.what} 주소의 서버 ${nameOfEx(twin.e)} 이(가) 이미 있습니다 — 같은 서버이거나 그 자리에 더 없는 서버면 그 등록을 먼저 지우고, 지금도 있는 다른 서버면 주소를 확인하세요)` : '';
    if (no && !toCentral) { reject('existing-conflict', no); done(); continue; }
    const scan = idracHost && vc && exIdr && !t(exIdr.vcenterId) ? exIdr : null;   // 이 행이 이 법인의 것으로 가져가는 미귀속(스캔) 등록 — 스캔은 어느 법인의 장비인지 모른다(77회차: 이미 그 주소에 있는 등록이라고 다른 법인 · 다른 장비라는 말이 빠졌다)
    if (!ctx.isEdge && (where !== 'edge' || scan)) {
      // 이 행이 새로 쓰는 주소만(이미 그 주소인 항목의 갱신에는 다시 말하지 않는다)
      const other = [...(ik && (scan || !(exIdr && idracAtOf(exIdr.host) === idracAtOf(idracHost))) ? ID.idracAt(ik, look.spot) : []), ...(where !== 'edge' && ok && !(exOs && osKeyOf(exOs.host, exOs.port) === ok) ? ID.osAt(ok) : [])]
        .filter((e) => t(e.vcenterId) !== vc && e !== who.spare && e !== scan && (where !== 'edge' || t(e.vcenterId)) && !hiddenEx(t(e.vcenterId)));
      if (other.length) warn('addr-other-corp', [...new Set(other.map((e) => t(e.name)))].slice(0, 5).join(' · '));
      if (where !== 'edge' && who.spare && !hiddenEx(t(who.spare.vcenterId))) { const e = who.spare; const h = idracKeyOf(e.host); warn('scan-left', `‘${t(e.name)}’${idracKeyOf(e.name) === h ? '' : `(${h})`}`); }
    }
    if (scan && deviceTagOf(tag) && deviceTagOf(scan.serviceTag) && deviceTagOf(tag) !== deviceTagOf(scan.serviceTag)) warn('scan-other-tag', t(scan.serviceTag));
    // 엣지로 옮기는 행: 이 접속처의 다른 등록(스캔이 만든 것 · 한 장비를 두 번 등록한 것)은 중앙에 남는다 — 중앙과 엣지가 같은 iDRAC 을 함께 연다. 그 등록은 이 행의 것이 아니라 옮기지 않고 말만 한다
    if (where === 'edge' && ik) { const box = deviceTagOf(tag) || deviceTagOf(exIdr?.serviceTag); const left = ID.idracAt(ik, look.spot).filter((e) => e !== exIdr && e.enabled !== false && !(box && deviceTagOf(e.serviceTag) && deviceTagOf(e.serviceTag) !== box) && sameCorp(t(e.vcenterId), vc) && !hiddenEx(t(e.vcenterId))); if (left.length) warn('scan-left-edge', left.slice(0, 5).map((e) => `‘${t(e.name)}’`).join(' · ')); }
    // 72회차 R72L-1: 이 법인에서 처음 쓰는 이름인데 다른 법인에 같은 이름이 있으면 말한다(예전에는 그 서버를 이 서버로 바꿨다)
    if (!ctx.isEdge && !carry && (scan || ![exIdr, exOs].some((e) => e && lc(e.name) === lc(name) && (!vc || t(e.vcenterId))))) {   // 이름이 같은 미귀속 스캔을 고치는 행도 이 법인에서는 처음이다
      const there = [...ID.named(name).map((e) => t(e.vcenterId)), ...(foreign ? [t(foreign.corp)] : [])].filter((v) => v && v !== vc && !hiddenEx(v));
      if (there.length) warn('name-other-corp', [...new Set(there)].slice(0, 5).map((v) => corps.find((x) => x.id === v)?.name || v).join(' · '));
    }
    if (where === 'edge' && (foreign || heldOther)) {
      const at = t((foreign || heldOther).corp); if (hiddenEx(at)) hidden = true;
      else { reject('edge-name-taken', `(${corps.find((x) => x.id === at)?.name || at || '미귀속'}${foreign ? '' : ' — 엣지로 옮기는 중이거나 이동을 취소하는 중'})`); done(); continue; }
    }
    if (where === 'edge') { const first = sameName.find((x) => x.edge); if (first) { reject('dup-name', `(${first.line}행 — 엣지로 배포하는 서버는 법인이 달라도 이름으로 구분합니다)`); done(); continue; } seenName.edge = true; }
    let edgeClash = '';
    const byTag = new Set(ctx.isEdge ? [] : [deviceTagOf(tag), ...read].flatMap((x) => edgeBy.tag.get(x) || []));   // 서비스 태그(적지 않은 중앙 행은 그 접속처에서 스캔이 읽은 것)는 장비 하나다 — 법인 · 엣지가 달라도 같은 서버(70회차: 이름과 법인을 함께 바꾼 행이 두 엣지에 남았다)
    for (const x of ctx.isEdge ? [] : [...byTag, ...(idracHost ? edgeBy.idrac.get(idracAtOf(idracHost)) || [] : []), ...(osHost ? edgeBy.os.get(`${hostKeyOf(osHost)}:${osPort}`) || [] : [])]) {
      if (lc(x.name) === lc(name) || (!byTag.has(x) && t(x.corp) !== vc && !(where === 'edge' && lc(x.agent) === lc(agent)))) continue;   // 사설 주소는 법인끼리 겹친다 — 같은 법인이거나 같은 엣지일 때만 같은 서버로 본다
      if (x.pending && where === 'edge' && lc(x.agent) === lc(agent)) continue;   // 같은 엣지면 그 엣지가 앞 이름의 항목을 갱신하거나 지우고 만든다(R69M-4)
      if (hiddenEx(t(x.corp))) hidden = true; else edgeClash = edgeClash || (x.pending ? '(엣지 배포에서 뺀 서버 — 엣지가 아직 반영하지 않았습니다. 반영한 뒤 다시 올리세요)' : '(엣지 배포 목록 — 이름을 바꾸려면 앞 이름의 행을 배포에서 먼저 빼고, 엣지가 반영한 뒤 다시 올리세요)');
    }
    if (edgeClash) { reject('existing-conflict', edgeClash); done(); continue; }
    // 69회차 R69M-1: 주소가 빈 쪽에 적은 값은 쓰지 않는다 — 예전에는 말없이 버렸다
    const typed = row.cells || {};
    const unused = [
      ...(t(typed.idrac_host) ? [] : ['idrac_cred', ...((where !== 'edge' ? exIdr && tag && lc(exIdr.serviceTag) !== lc(tag) : carry && t(typed.service_tag) && lc(tag) !== lc(typed.service_tag)) ? ['service_tag'] : [])]),
      ...(t(typed.os_host) ? [] : ['os_port', 'os_cred', 'os_key', 'mounts', ...(where !== 'edge' || !osHost ? ['note'] : [])]),   // 메모는 OS 등록의 칸이다 — 배포 행에 OS 가 없으면 엣지도 쓰지 않는다
    ].filter((k) => t(typed[k]));
    if (unused.length) warn('cells-unused', unused.join(' · '));
    for (const ex of [exIdr, exOs, exEdge && { vcenterId: exEdge.corp }]) {
      if (!ex) continue;
      const exVc = t(ex.vcenterId);
      if (!exVc) { if (!ctx.fullScope) { reject('existing-unassigned'); break; } }
      else if (!canWrite(exVc)) { reject('existing-forbidden'); break; }
    }
    if (res.code) { done(); continue; }
    // 반증 F8 · 감사 M-3: 엣지 적용은 '이 배포가 만든 항목' 또는 자기 법인 귀속 항목만 갱신한다(엣지 관리자가 손으로 둔 항목은 이름이 같아도 건드리지 않는다).
    if (typeof ctx.canUpdateExisting === 'function' && ((useI && !ctx.canUpdateExisting(useI, 'idrac', { name, tag })) || (useO && !ctx.canUpdateExisting(useO, 'os', { name, tag })))) { reject('existing-not-deployed'); done(); continue; }
    if (toCentral) { reject('edge-to-central'); done(); continue; }
    // ⑥ 자격 칸 — 공통 계정 · 키(값은 결과에 싣지 않는다).
    //   엣지 배포 행(중앙 → 엣지)은 이름을 **엣지가 자기 저장소에서** 찾는다 — 중앙은 이름 꼴만 본다(키 · 비밀은 법인 밖으로 나가지 않는다).
    const remote = where === 'edge';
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
    // 70회차 R70S-1 · 2: 엣지 배포 행은 **배포 행의 칸**으로 본다(배포할 행 = 비교하는 행 — edgeNeedsApproval). 중앙 등록부 행은 이름 토큰으로.
    const edgePrev = exEdge && lc(exEdge.agent) === lc(agent) ? exEdge : null;   // 다른 엣지의 행은 이 엣지에겐 새 항목
    const edgeTok = remote ? { idracHost, idracCred: usesIdracAcc ? idracCredRaw : '', osHost, osPort: osHost ? osPort : 22, osCred: usesOsAcc ? osCredRaw : '',
      osUser: osHost ? indivUserOf(osCredRaw) : '', osKey: osHost ? (lc(osKeyRaw) === 'password' ? 'password' : osKeyRaw) : '' } : null;
    const needsApproval = remote && edgeNeedsApproval(edgePrev, edgeRowFromPlan(edgeTok));
    let binds = remote ? needsApproval : bindNameDecision({ exOs, exIdr, osHost, osPort, idracHost, osCredRaw, osKeyRaw, idracCredRaw, usesOsAcc, usesKey, usesIdracAcc, nameOfAcc, nameOfKey, idrCopyName });
    if (binds && !ownerOk) { reject('bind-owner-only'); done(); continue; }
    const credOk = (acc) => accountCorpOk(acc.corp, vc);   // 6회차 A2: 공통 계정 저장의 서버 대조와 같은 함수(placement.accountCorpOk)
    let idracAcc = null; let idracStale = false;
    // 70회차 R70S-3: 사람이 적지 않고 배포 행에서 이은 계정 · 키 **이름**은 결과(화면 · CSV)에 싣지 않는다 — 범위 계정에는 그 이름을 가린다(v2.954 A-4). 누구에게나 같은 글로.
    const shown = (cell, name_) => (t(typed[cell]) ? name_ : KEPT_NAME);
    const idracCred = t(c.idrac_cred);
    /** 이 행의 주소 · 계정명으로 저장하면 지금 비밀번호를 버리는가 — 등록 저장과 같은 판정(`idracInputIssue` 의 dropsSecret). */
    const idracDrops = (username) => typeof ctx.idracIssue === 'function' && ctx.idracIssue({ id: exIdr.id, name, host: idracHost, username, serviceTag: tag, vcenterId: vc }, exIdr).dropsSecret === true;
    if (idracHost) {
      if (idracCred && !INDIVIDUAL.has(lc(idracCred))) {
        if (remote) {
          if (!nameOk(idracCred)) { reject('idrac-cred-missing'); done(); continue; }
          res.cred = shown('idrac_cred', idracCred);
          const a = exIdr && ownerOk && typeof ctx.idracCopyState === 'function' ? ctx.accountByName?.('idrac', idracCred) : null;   // 비밀번호가 다르다는 말은 소유자 등급에만
          if (a && ctx.idracCopyState(exIdr.id, a.id) === 'own') warn('edge-cred-own');
        }
        // 69회차 R69M-6: 묶음이 아닌(= 그 이름의 사본 기록이 있는) 행이라도 소유자 등급이 아니면 복사하지 않는다 — 사본 기록은 항목 id 뿐이라, 항목의 주소를 손으로 바꾼 뒤
        //   같은 계정 이름으로 올리면 공통 비밀번호가 승인 없이 새 주소로 갔다. 저장값과 다른지도 말하지 않는다(비밀번호를 맞혀 보는 길이 되지 않게).
        else if (exIdr && !ownerOk) { warn('idrac-cred-owner'); res.cred = idracCred; }
        else {
          idracAcc = typeof ctx.accountByName === 'function' ? ctx.accountByName('idrac', idracCred) : null;
          if (!idracAcc) { reject('idrac-cred-missing'); done(); continue; }
          if (!credOk(idracAcc)) { reject('cred-other-corp'); done(); continue; }
          res.cred = idracAcc.name;
          // 69회차 R69M-5: 사본이 지금 계정과 다르면(계정 비밀번호를 바꿨다 · 다른 계정으로 바꿨다 · 손으로 고쳤다) 복사가 일어난다 — 예전에는 계정명만 견줘 '변화 없음' 이라 새 비밀번호가 들어가지 않았다
          //   2026-12-22 R71M-1(main 병합 — 비밀번호 일괄 변경이 항목의 저장 비밀번호를 고친다): 복사한 뒤 **그 항목만** 바뀐 것('own')은 그대로 둔다 — 예전에는 같은 CSV 를 다시 올리거나
          //   엣지가 다음 판을 받을 때마다 공통 계정의 옛 비밀번호로 되돌아가 수집이 인증 실패로 멈췄다. 접속처가 바뀌어 저장 비밀번호를 잇지 못하는 행은 공통 계정 것을 복사한다(저장과 같은 판정).
          const st = exIdr && typeof ctx.idracCopyState === 'function' ? ctx.idracCopyState(exIdr.id, idracAcc.id) : 'fresh';
          if (st === 'own' && !idracDrops(exIdr.username)) { warn('idrac-cred-own'); idracAcc = null; }
          else if (st === 'own') { warn('idrac-cred-own-moved'); idracStale = true; binds = true; }
          else if (st !== 'fresh') { idracStale = true; binds = true; }
          else if (exIdr && idracEndpointMoves(exIdr.host, idracHost)) binds = true;   // R71M-2: 포트 · 스킴만 바뀐 주소도 새 접속처다 — 공통 비밀번호를 거기 저장하는 행은 묶음(본인 OTP)
        }
      } else if (remote && exIdr) { reject('edge-move-cred', '(idrac_cred)'); done(); continue; }   // 69회차 R69W-1
      else if (!exIdr) { reject('idrac-cred-required'); done(); continue; }
      else if (!idracCred) warn('idrac-cred-kept');
    }
    let osAcc = null; let osUser = ''; let keyRef = ''; let osAuth = ''; let osCredName = '';
    const osCred = t(c.os_cred); const osKey = t(c.os_key);
    if (osHost) {
      const indiv = indivUserOf(osCred);
      if (indiv) osUser = indiv;
      else if (osCred && !INDIVIDUAL.has(lc(osCred))) {
        if (remote) { if (!nameOk(osCred)) { reject('os-cred-missing'); done(); continue; } osCredName = osCred; }
        else {
          osAcc = typeof ctx.accountByName === 'function' ? ctx.accountByName('os', osCred) : null;
          if (!osAcc) { reject('os-cred-missing'); done(); continue; }
          if (!credOk(osAcc)) { reject('cred-other-corp'); done(); continue; }
          osCredName = osAcc.name;
        }
        { const v = remote ? shown('os_cred', osCredName) : osCredName; if (!res.cred) res.cred = v; else if (res.cred !== v || v !== KEPT_NAME) res.cred = `${res.cred} · ${v}`; }
      } else if (remote && exOs) { reject('edge-move-cred', '(os_cred)'); done(); continue; }   // 69회차 R69W-1(엣지는 키를 골라도 os_cred 를 요구한다 — 새 항목의 계정명)
      else if (!exOs) { reject('os-cred-empty'); done(); continue; }
      if (lc(osKey) === 'password') {
        osAuth = 'password';
        if (osAcc && !osAcc.hasPassword) { reject('password-no-secret'); done(); continue; }
        if (!osAcc && !osCredName) warn('os-password-later');
      } else if (osKey) {
        if (remote) { if (!nameOk(osKey)) { reject('key-missing'); done(); continue; } res.key = shown('os_key', osKey); }
        else {
          const k = typeof ctx.keyByName === 'function' ? ctx.keyByName(osKey) : null;
          if (!k) { reject('key-missing'); done(); continue; }
          if (k.status === 'retired') { reject('key-retired'); done(); continue; }
          keyRef = k.id; res.key = k.name;
        }
      } else if (!osAcc && !osCredName && !(exOs && !osCred)) warn('os-no-auth');
      else if (!osCred && exOs) warn('os-cred-kept');
    }
    if (remote) warn('edge-names');
    // ⑦ 저장 규칙 검증(복제하지 않는다 — 등록부 함수)
    const idrId = exIdr ? exIdr.id : (idracHost ? freeIdrId(deviceTagOf(tag) ? tag : name) : '');
    const mountsIn = listOf(c.mounts);
    const sm = typeof ctx.sanitizeMounts === 'function' ? ctx.sanitizeMounts(mountsIn.length ? mountsIn : ['/']) : { mounts: mountsIn, errors: [] };
    if (osHost && !mountsIn.length && !exOs) warn('mounts-default');
    const en = boolOf(c.enabled);
    if (en === undefined) { reject('bad-enabled'); done(); continue; }
    if (t(c.note).length > 500) { reject('bad-note'); done(); continue; }
    const osBody = osHost ? {
      host: osHost, port: osPort, username: osAcc ? osAcc.username : (osUser || (exOs ? exOs.username : '')),
      mounts: mountsIn.length && sm.mounts.length ? sm.mounts : (exOs?.mounts?.length ? exOs.mounts : ['/']),   // 69회차 R69M-1: 빈칸은 저장값 그대로(예전에는 '/' 로 바꿨다 — 변경으로 보이지도 않았다)
    } : null;
    if (osBody) {
      if (sm.errors?.length) { res.action = 'reject'; res.code = 'bad-mounts'; res.reason = `mounts: ${String(sm.errors[0]).slice(0, 200)}`; done(); continue; }
      const issue = typeof ctx.osIssue === 'function' ? ctx.osIssue({ ...osBody, username: osBody.username || 'root' }) : null;
      if (issue) { res.action = 'reject'; res.code = 'os-invalid'; res.reason = `os_host: ${issue}`; done(); continue; }
    }
    // 반증 F3: keepCred 는 os_cred 와 os_key 가 **둘 다** 비었을 때만 — os_key 만 바꾼 행은 키 · 인증 방식을 실제로 바꾸고 공통 계정만 잇는다.
    const osPlan = osHost ? { id: exOs ? exOs.id : '', host: osHost, port: osPort, username: osBody.username, credRef: osAcc ? osAcc.id : (osCred ? '' : (exOs?.credRef || '')),
      keyRef: osKey ? keyRef : (osCred ? '' : (exOs?.keyRef || '')), osAuth: osKey ? osAuth : (osCred ? '' : (exOs?.osAuth || '')), keepCred: !osCred && !osKey && !!exOs, mounts: osBody.mounts, existing: !!exOs } : null;
    // r3(R-N1): 찾은 뒤 — 적용이 등록부에 보낼 본문 그대로 choke point 와 같은 함수로 본다(이름 판정이 놓친 묶음이 있으면 여기서 잡는다).
    if (osPlan && !remote && !binds && bindOfWrite(exOs, osWriteOf(osPlan, exOs)).binds) {
      if (!ownerOk) { reject('bind-owner-only'); done(); continue; }
      binds = true;
    }
    /*
     * 4회차 점검 D1: 이 쓰기 뒤 **효력 키**(서버 키 → 공통 계정 기본 키 · 비밀번호 고정이면 없음)를 이 서버(행 법인 · 이름)에 써도 되는가 —
     *   판정은 placement.keyWriteIssue(= keyPlacementIssue · 접속 때 resolveOsAuth 와 같은 함수). 효력 참조는 적용 본문 그대로 bindOfWrite 로(등록부가 저장할 값).
     *   폴더 밖은 거부(B-4 '쓰기 전에 거절') · 허용 기능에 없는 수집은 경고 · 키 · 법인 · 이름이 그대로인 갱신은 판정하지 않는다(이 쓰기가 만든 문제가 아니다).
     *   엣지 배포 행(remote)은 중앙이 키를 모른다 — 엣지 적용이 같은 분석으로 자기 키를 본다(엣지 노드는 isEdge · remote 아님).
     */
    // 69회차 R69W-2: 이 쓰기가 남길 인증을 등록부(applyServerInput)와 같은 판정으로 미리 본다 — 비밀번호는 접속처(accessMoved — host · port · username)가 바뀌면 버리고 · 참조는 bindOfWrite.
    //   분석은 비밀을 받지 않는다 — '있는가'(hasPassword)만.
    let osCarried = false;
    if (osPlan && !remote && exOs) {
      const wb = osWriteOf(osPlan, exOs);
      const moved = accessMoved({ host: exOs.host, port: Number(exOs.port) || 22, username: exOs.username || 'root' }, { host: wb.host, port: wb.port, username: wb.username }, ['host', 'port', 'username']);
      const b = bindOfWrite(exOs, wb);
      const pwAfter = exOs.hasPassword === true && !moved;
      const had = exOs.hasPassword === true || !!exOs.keyRef || !!exOs.credRef;
      if (had && !pwAfter && !b.key && !b.cred && osPlan.keepCred) {
        const w = { code: 'os-cred-dropped', text: WARN['os-cred-dropped'] };
        const at = res.warnings.findIndex((x) => x.code === 'os-cred-kept');
        if (at >= 0) res.warnings[at] = w; else res.warnings.push(w);
      }
      const acc = b.cred && !osAcc && typeof ctx.accountById === 'function' ? ctx.accountById(b.cred) : null;   // 이 행이 적지 않았는데 남는 공통 계정
      // 71회차(메인 재현 — R71W-1 을 고치다 찾음 · 7b 부터): 법인만 바꾸고 os_cred 를 비운 행이 앞 법인 전용 계정을 그대로 썼다 — 이름을 적으면 거부하고, 서버 설정 저장(bmPlacementIssue)도 거부하는 일이다
      if (acc && t(exOs.vcenterId) !== vc && !credOk(acc)) { reject('cred-other-corp', '(os_cred 가 비어 지금 쓰는 공통 계정을 잇는데, 그 계정은 앞 법인 것입니다 — 이 법인이 쓸 수 있는 계정을 os_cred 에 적으세요)'); done(); continue; }
      if (acc && osKey) { osCarried = true; warn(b.moved ? 'os-acc-moved' : 'os-acc-kept', ownerOk ? `(‘${acc.name}’)` : ''); }   // 이름은 소유자 등급에만(범위 계정에는 계정 이름을 가린다)
      // 같은 접속처의 저장 비밀번호가 그대로 남으면 '인증 수단이 없습니다' 는 사실이 아니다('개별:계정명' 을 다시 적은 갱신) · 이어지는 공통 계정에 비밀번호가 있으면 따로 넣을 것이 없다
      if (pwAfter || acc?.hasPassword) res.warnings = res.warnings.filter((x) => x.code !== 'os-no-auth' && x.code !== 'os-password-later');
    }
    if (osPlan && !remote && typeof ctx.effectiveKeyOf === 'function') {
      const wb = osWriteOf(osPlan, exOs);
      const b = bindOfWrite(exOs, wb);
      const after = ctx.effectiveKeyOf({ key: b.key, cred: b.cred, osAuth: wb.osAuth !== undefined ? wb.osAuth : (exOs?.osAuth === 'password' ? 'password' : '') });
      const before = exOs ? { keyId: ctx.effectiveKeyOf(entryTokens(exOs))?.id || '', vcenterId: exOs.vcenterId, name: exOs.name } : null;
      const ki = keyWriteIssue(after, { vcenterId: vc, name }, before);
      if (ki.folder) { reject('key-folder'); done(); continue; }
      if (ki.blocked.length) warn('key-feature', `— 막히는 수집: ${featureLabels(ki.blocked)}`);
    }
    let idrHostNorm = '';
    if (idracHost) {
      const r = typeof ctx.idracIssue === 'function'
        ? ctx.idracIssue({ id: idrId, name, host: idracHost, username: idracAcc ? idracAcc.username : (exIdr ? exIdr.username : 'pending'), serviceTag: tag, vcenterId: vc }, exIdr)
        : { issue: null, host: idracHost };
      if (r.issue) { res.action = 'reject'; res.code = 'idrac-invalid'; res.reason = `idrac_host: ${r.issue}`; done(); continue; }
      idrHostNorm = r.host;
      // 68회차 R68W-2: 계정을 고르지 않은 행(비밀번호를 싣지 않는다)이 접속처를 옮기면 적용이 저장 비밀번호를 버린다 — 저장과 같은 판정(r.dropsSecret)으로 미리 말한다.
      //   엣지 배포 행은 엣지가 자기 등록부 · 계정 이름으로 등록한다(중앙 항목의 비밀을 잇지 않는다 — 이 판정의 대상이 아니다).
      if (r.dropsSecret === true && !idracAcc && exIdr && where !== 'edge') {
        const at = res.warnings.findIndex((x) => x.code === 'idrac-cred-kept' || x.code === 'idrac-cred-owner');
        const w = { code: 'idrac-cred-dropped', text: WARN[res.warnings[at]?.code === 'idrac-cred-owner' ? 'idrac-cred-dropped-owner' : 'idrac-cred-dropped'] };
        if (at >= 0) res.warnings[at] = w; else res.warnings.push(w);
      }
    }
    // ⑧ 분류 · 용도 · 역할 · 스위치(형식)
    const cls = lc(c.class);
    if (cls && !CLASSES.includes(cls)) { reject('bad-class'); done(); continue; }
    const apps = listOf(c.purposes);
    if (apps.some((a) => !(ctx.knownApps || []).includes(a))) { reject('bad-purpose'); done(); continue; }
    const role = lc(c.role);
    if (role && !(ctx.knownRoles || []).includes(role)) { reject('bad-role'); done(); continue; }
    // 70회차 R70W-5: 엣지 배포 행은 옮기는 중앙 항목의 태그를 잇는다 — 분류 · 용도는 **배포 행에 실릴 태그**로 판정한다(예전에는 '적용하지 않습니다' 라고 한 뒤 엣지가 적용했고,
    //   전체 범위만 바꾸는 class 가 태그 칸을 비운 행으로 지나갔다)
    const tagUse = tag || (remote && idracHost ? t(exIdr?.serviceTag) : '');
    if ((cls || apps.length || role) && !tagUse) warn('purpose-no-tag');
    // 감사 M-2 · 반증 F10: class(함대 분류 — exclude 포함)는 전 법인 설정(기존 PUT /fleet/tag = fleetFullScopeOnly) → 전체 범위만.
    if (cls && tagUse && !ctx.fullScope) { reject('class-full-scope'); done(); continue; }
    // purposes · role 은 그 service_tag 가 **쓰기 범위 안 수집 대상**으로 해석될 때만(purposeWrite 와 같은 판정: 조회 밖 = 없음 · 쓰기 밖 = 403).
    let purposeOk = (apps.length || role) && !!tagUse;
    let purposeKey = ''; let purposeClearPair = '';
    if (purposeOk && typeof ctx.tagTarget === 'function') {
      const tt = ctx.tagTarget(tagUse);
      const tvc = tt ? t(tt.vcenterId) : '';
      if (!tt || (tvc ? !canView(tvc) : !ctx.fullScope)) { purposeOk = false; warn('purpose-unresolved'); }
      else if (tvc ? !canWrite(tvc) : false) { reject('purpose-forbidden'); done(); continue; }
      // 2차 재확인 G1: 공통 태그면(같은 태그 서버가 여럿 · 공통 기본값 · 둘 이상 법인) 어느 서버 것인지 몰라 적용하지 않는다 — 상세 화면에서 서버마다.
      else if (tt.common === true) { purposeOk = false; warn('purpose-common-tag'); }
      else { purposeKey = t(tt.purposeKey); purposeClearPair = t(tt.clearPair); }
    }
    // 반증 F4: OS 만 등록한 행이 이 노드 함대(iDRAC · vCenter)에 없으면 성능 수집 대상이 아니다 — 결과가 말한다(대상 집합은 바꾸지 않는다).
    if (osHost && !idracHost && where !== 'edge' && typeof ctx.fleetHas === 'function' && !ctx.fleetHas({ name, vc, osHost, tag })) warn('os-only-untracked');
    const sw = t(c.switch_port);
    if (sw) {
      const parts = listOf(sw);
      if (parts.some((p) => !/^[A-Za-z0-9._-]{1,32}\s*=\s*[A-Za-z0-9._-]{1,64}\s*:\s*[A-Za-z0-9/._-]{1,32}$/.test(p))) { reject('bad-switch'); done(); continue; }
      warn('switch-later');
    }
    // ⑨ 무엇이 바뀌는가(갱신 · 변화 없음) — 경로 변경 · 주소 변경 경고
    //   71회차 R71W-4: 엣지 포탈의 등록은 엣지가 수집한다(적용도 늘 edge 로 적는다) — 예전에는 iDRAC 만 있는 서버를 다시 올리면 '변화 없음' 이면서 'central → edge 로 바뀝니다' 였다
    const prevVia = useO?.collectVia || (exEdge || (ctx.isEdge && (useI || useO)) ? 'edge' : (useI || useO ? 'central' : ''));
    if (prevVia && res.via && prevVia !== res.via && !(prevVia === 'auto')) warn('via-moved', `(${prevVia} → ${res.via})`);
    if (exOs && osHost && !osCarried && hostKeyOf(exOs.host) !== hostKeyOf(osHost)) warn('address-moved');
    // 71회차 R71L-3 · 4: 어느 서버의 이름을 바꾸는지 말한다(예전에는 바뀐 칸 'name' 뿐이라 남의 등록을 이어받는지 알 수 없었다) · 주소가 빈 쪽의 짝은 앞 이름 그대로 남는다
    const was = [...new Set([idracHost && exIdr, osHost && exOs].filter((e) => e && lc(e.name) !== lc(name)).map((e) => `‘${t(e.name)}’`))];
    if (was.length) warn('renames', was.join(' · '));
    //   72회차: 법인을 옮기는 것도 말한다 — 태그를 적지 않은 행은 이름과 주소로만 이었다(두 법인에 이름 · 사설 주소가 같은 서버가 따로 있으면 남의 등록을 옮기는 것이다)
    const from = [...new Set([idracHost && exIdr, osHost && exOs, exEdge && { vcenterId: exEdge.corp }].filter((e) => e && t(e.vcenterId) && t(e.vcenterId) !== vc).map((e) => t(e.vcenterId)))];
    if (from.length && !ctx.isEdge) warn('corp-moves', from.map((v) => corps.find((x) => x.id === v)?.name || v).join(' · '));
    //   72회차: 법인을 옮기는 행도 — 짝은 이름과 법인으로 잇는다
    const leftBehind = (e) => !!e && (lc(e.name) !== lc(name) || (!ctx.isEdge && t(e.vcenterId) !== '' && t(e.vcenterId) !== vc));
    if (idracHost && leftBehind(who.unsure)) warn('pair-unsure', `OS ‘${t(who.unsure.name)}’`);
    if (idracHost && !osHost && leftBehind(osPrev)) warn('pair-left', `OS ‘${t(osPrev.name)}’`);
    else if (osHost && !idracHost) { const left = [exIdr, mate].find(leftBehind); if (left) warn('pair-left', `iDRAC ‘${t(left.name)}’`); }
    if (where === 'edge') warn('edge-deploy', `(${agent})`);
    const moves = where === 'edge' && !!(useI || useO); if (moves) warn('edge-move');   // 69회차 R69W-1: 이 행이 옮기는 중앙 항목(보관 → 확인 뒤 지움)
    const changes = [];
    const differs = (a, b) => t(a) !== t(b);
    if ((idracHost && exIdr && differs(exIdr.name, name)) || (osHost && exOs && differs(exOs.name, name))) changes.push('name');   // 69회차 R69M-4: 적용은 이름도 바꾼다 — 예전에는 이름만 바꾼 행이 '변화 없음' 이라 적용되지 않았다
    if (idracHost) {
      if (!exIdr) res.idrac = 'new';
      else {
        if (differs(exIdr.host, idrHostNorm)) changes.push('idrac_host');
        if (differs(exIdr.serviceTag, tag) && tag) changes.push('service_tag');
        if (differs(exIdr.vcenterId, vc)) changes.push('corp');
        if (idracAcc && (idracStale || differs(exIdr.username, idracAcc.username) || differs(idrCopyName(exIdr.id), idracAcc.name))) changes.push('idrac_cred');
        if (en !== null && (exIdr.enabled !== false) !== en) changes.push('enabled');
        res.idrac = 'update';
      }
    }
    if (osHost) {
      if (!exOs) res.os = 'new';
      else {
        if (hostKeyOf(exOs.host) !== hostKeyOf(osHost) || (Number(exOs.port) || 22) !== osPort) changes.push('os_host');
        if (osBody.username && differs(exOs.username, osBody.username)) changes.push('os_cred');
        // 69회차 R69M-5: 인증 칸은 **적용이 쓸 본문**과 견준다 — 예전에는 '있는 값' 만 견줘, 공통 계정 · 키 · 비밀번호 고정을 떼는 행(계정명이 같은 '개별:' · 'os_cred 만')이 '변화 없음' 이었다
        const wb = osPlan && !remote ? osWriteOf(osPlan, exOs) : {};
        if (wb.credRef !== undefined && t(exOs.credRef) !== t(wb.credRef)) changes.push('os_cred');
        if ((wb.keyRef !== undefined && t(exOs.keyRef) !== t(wb.keyRef)) || (wb.osAuth !== undefined && t(exOs.osAuth) !== t(wb.osAuth))) changes.push('os_key');
        if (mountsIn.length && sm.mounts.join(';') !== (exOs.mounts || []).join(';')) changes.push('mounts');
        if (differs(exOs.vcenterId, vc)) changes.push('corp');
        if (res.via && differs(exOs.collectVia, ctx.isEdge ? 'edge' : via)) changes.push('collect_via');   // 적용이 쓸 값과 견준다(엣지는 빈칸 · auto 도 edge 로 적는다)
        if (en !== null && (exOs.enabled !== false) !== en) changes.push('enabled');
        if (t(c.note) && differs(exOs.note, c.note)) changes.push('note');
        res.os = 'update';
      }
    }
    if (moves) changes.push('collect_via');   // 중앙 항목 → 엣지 배포 목록
    let edgeRow = null;
    if (where === 'edge') {
      // 엣지에는 새 항목이다 — 이 행이 옮기는 중앙 항목의 값(태그 · 켬/끔 · 메모)을 빈칸 대신 싣는다(비밀 · 계정은 싣지 않는다). 분류 · 용도 · 역할 빈칸은 지금 배포 행의 값
      const moving = [useI, useO].filter(Boolean);
      const off = moving.filter((x) => x.enabled === false).length;
      const on = moving.length - off + (carry ? 1 : 0);   // 꺼진 배포 행은 cellsKeepingEdgeRow 가 enabled=false 로 채웠다(en !== null)
      if (en === null && off && on) warn('edge-enabled-mixed');
      edgeRow = edgeRowFromPlan({ name, vc, tag: tagUse, ...edgeTok, mounts: osBody ? osBody.mounts : [], enabled: en === null && off && !on ? false : en,
        note: t(c.note) || (osHost ? t(exOs?.note) : ''), cls: (tagUse && cls) || t(carry?.cls), apps: purposeOk && apps.length ? apps : (carry?.apps || []), role: purposeOk && role ? role : t(carry?.role) }, agent);
      // 승인(bindOk — 엣지는 이 값이 true 인 행만 저장 비밀을 주소에 묶는다): 비밀을 쓰는 쪽은 여기 오기 전에 모두 승인됐다 — 앞 행에서 이은 쪽이거나, 소유자 + OTP 로만 적용되는 이 행(binds)이다.
      edgeRow.bindOk = edgeUsesSecret(edgeRow);
    }
    if (where === 'edge' && exEdge) {
      if (edgeRowDiffers(exEdge, edgeRow) || needsApproval) changes.push('edge-row');   // 승인만 빠진 행(앞 판이 승인을 잃은 행)도 다시 배포한다 — '변화 없음' 이면 되돌릴 길이 없었다
      if (lc(exEdge.agent) !== lc(agent)) changes.push('collect_via');
    }
    // 71회차 R71W-10: 지금 값과 견준다 — 예전에는 분류 · 용도를 적기만 하면 늘 '갱신' 이었고, 태그가 없어 쓰지 않는 행도 그랬다. 못 읽었으면 빈 값과 견줘 바뀌는 것으로 본다(적용이 까닭을 말하며 멈춘다)
    if (tagUse && (cls || (purposeOk && (apps.length || role)))) {
      const now = (where === 'edge' ? exEdge : ctx.tagsNow?.({ tag: tagUse, key: purposeKey || tagUse, pair: purposeClearPair })) || {};
      const has = new Set(now.apps || []); const want = new Set(apps);
      if ((cls && t(now.cls) !== cls) || (purposeOk && ((apps.length && (has.size !== want.size || apps.some((a) => !has.has(a)))) || (role && t(now.role) !== role)))) changes.push('tags');
    }
    res.changes = [...new Set(changes)];
    const isNew = where === 'edge' ? (!exEdge && !moves) : (res.idrac === 'new' || res.os === 'new');   // 반증 F17: 배포 행이 있으면 '갱신'
    res.action = isNew ? 'new' : (res.changes.length ? 'update' : 'unchanged');
    // 적용 계획(비밀 없음 — 이름 · id 참조만). apply 가 그대로 쓴다.
    res.plan = {
      where, agent, vc, name, tag,
      edgeRow,
      idrac: idracHost ? { id: idrId, host: idracHost, accountId: idracAcc ? idracAcc.id : '', accountName: idracAcc ? idracAcc.name : '', keepCred: !idracAcc && !!exIdr, existing: !!exIdr } : null,
      os: osPlan,
      enabled: en, note: t(c.note), cls, apps: purposeOk ? apps : [], role: purposeOk ? role : '', via,
      ...(purposeOk && purposeKey ? { purposeKey } : {}), ...(purposeOk && purposeClearPair ? { purposeClearPair } : {}),   // G1: 저장 키(상세 화면과 같은 규칙)
      moveFromEdge: exEdge && (where !== 'edge' || lc(exEdge.agent) !== lc(agent)) ? lc(exEdge.agent) : '',   // 69회차: 다른 엣지로 옮기는 행도(적용이 앞 엣지 배포에서 뺀다)
      moveToEdge: moves,
      hidden, binds,
    };
    if (binds) { summary.needOwner += 1; warn('needs-owner'); }
    if (where === 'edge') summary.edge += 1; else summary.central += 1;
    done();
  }
  // 서로의 이름 · 주소를 맞바꾸는 행들은 순서대로 다시 올려도 끝나지 않는다 — '다시 올리세요' 대신 푸는 길을 말한다(72회차 R72L-3 ②)
  const ring = waitCycles(waits);
  for (const r of out) if (r.code === 'existing-conflict' && ring.has(r.line)) r.reason = `${ROW_CODE['existing-conflict']} (${waits.get(r.line)}행과 이름이나 주소를 서로 맞바꿉니다 — 한쪽을 임시 이름 · 주소로 먼저 올린 뒤, 이 파일을 다시 올리세요)`;
  // 72회차 R72L-7: 등록 상한 — 적용은 옮겨 가는 항목을 먼저 빼고 새 항목을 넣는다. 넘는 새 행(뒤에서부터)을 미리 거부한다
  if (Number.isFinite(ctx.osCap)) {
    const go = out.filter((r) => r.plan && !r.plan.hidden && r.action !== 'reject');
    const fresh = go.filter((r) => r.plan.where !== 'edge' && r.plan.os && !r.plan.os.existing);
    const over = osr.length - new Set(go.filter((r) => r.plan.where === 'edge' && r.plan.os?.existing).map((r) => r.plan.os.id)).size + fresh.length - ctx.osCap;
    for (const r of over > 0 ? fresh.slice(-over) : []) {
      summary[r.action] -= 1; summary.reject += 1; summary.central -= 1; if (r.warnings.length) summary.warn -= 1; if (r.plan.binds) summary.needOwner -= 1;
      Object.assign(r, { action: 'reject', code: 'os-full', reason: `${ROW_CODE['os-full']} (상한 ${ctx.osCap.toLocaleString('en-US')}대)` }); delete r.plan;
    }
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
/**
 * 69회차 R69M-1(메인 재현 · 7b단계부터): 이미 배포한 서버를 다시 올린 행의 빈칸 = 지금 배포 행의 값. 예전에는 배포 행을 통째로 바꿔, iDRAC 계정만 고친 CSV 가 OS 등록 · 마운트 · 메모 · 태그를
 *   배포에서 지우고 꺼 둔 서버를 켰다(엣지가 거부 0건으로 반영하면 보관한 중앙 OS 등록의 비밀번호도 지웠다).
 *  · 주소가 빈 쪽(iDRAC · OS)은 그 쪽 칸 전부가 그대로다(중앙 갱신과 같다 — 그 쪽 등록을 건드리지 않는다).
 *  · 주소가 같고 계정 칸이 비면 계정 이름도 그대로 · 주소가 바뀌었는데 비면 잇지 않는다(다른 접속처에 앞 계정을 보내지 않는다 — 분석이 계정을 요구한다).
 *  · 서비스 태그는 iDRAC 쪽의 값이다 — iDRAC 주소가 비면 태그도 그대로(중앙과 같다 · 74회차 R74L-1: 앞 서버의 iDRAC 주소에 뒤 서버의 태그가 붙은 행을 배포했다). 앞 행에 태그나 iDRAC 이 없으면 적은 태그를 쓴다.
 *  · 분류 · 용도 · 역할은 여기서 채우지 않는다(적은 값만 권한 · 대상 판정을 받는다 — 배포 행을 만들 때 잇는다).
 */
export function cellsKeepingEdgeRow(cells = {}, e = {}) {
  const c = { ...cells }; const cred = t(e.osCred) || (t(e.osUser) ? `개별:${t(e.osUser)}` : '');
  if (!t(c.service_tag) || (!t(c.idrac_host) && t(e.idracHost) && deviceTagOf(e.serviceTag))) c.service_tag = t(e.serviceTag);
  if (!t(c.idrac_host)) { c.idrac_host = t(e.idracHost); c.idrac_cred = c.idrac_host ? t(e.idracCred) : ''; }
  else if (!t(c.idrac_cred) && t(e.idracHost) && idracAtOf(c.idrac_host) === idracAtOf(e.idracHost)) c.idrac_cred = t(e.idracCred);   // 포트까지 같은 접속처일 때만(77회차 — 포트만 바꾼 행이 앞 계정을 다른 장비에 이었다)
  if (!t(c.os_host)) {
    c.os_host = t(e.osHost); c.os_port = c.os_host ? String(Number(e.osPort) || 22) : ''; c.os_cred = c.os_host ? cred : ''; c.os_key = c.os_host ? t(e.osKey) : ''; c.mounts = c.os_host ? (e.mounts || []).join(';') : '';
  } else {
    const same = t(e.osHost) !== '' && hostKeyOf(c.os_host) === hostKeyOf(e.osHost); const port = Number(e.osPort) || 22;
    if (same && !t(c.os_port)) c.os_port = String(port);
    if (same && !t(c.os_cred) && Number(c.os_port) === port) { c.os_cred = cred; if (!t(c.os_key)) c.os_key = t(e.osKey); }
    if (!t(c.mounts)) c.mounts = (e.mounts || []).join(';');
  }
  if (!t(c.enabled) && e.enabled === false) c.enabled = 'false';
  if (!t(c.note)) c.note = t(e.note);
  return c;
}
const EDGE_ROW_KEYS = ['corp', 'serviceTag', 'idracHost', 'idracCred', 'osHost', 'osPort', 'osCred', 'osUser', 'osKey', 'mounts', 'enabled', 'note', 'cls', 'apps', 'role'];
export function edgeRowDiffers(a = {}, b = {}) { return EDGE_ROW_KEYS.some((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)); }
/** 분석 결과에 실을 '배포 행에서 이은 이름' 의 글(이름은 싣지 않는다 — R70S-3). */
const KEPT_NAME = '(지금 값 그대로)';
const indivUserOf = (v) => (/^(개별|individual|user)\s*:\s*(.+)$/i.exec(t(v))?.[2] || '').trim().slice(0, 128);
/**
 * 엣지 배포 행이 저장 비밀(공통 계정 · SSH 키)을 주소에 묶는 **쪽**과 그 칸. 70회차 R70S-1 · 2(메인 재현): 예전에는 묶음 판정(포트 · 스킴을 뗀 주소)과 승인 잇기(일곱 칸 전부 글자 그대로)가 따로라 —
 *  · iDRAC 주소의 포트만 바꾸면 '묶음 아님 · 승인 안 이음' 이 되어 엣지가 계정을 복사하지 않고 저장 비밀번호를 버렸고, 같은 CSV 를 다시 올려도 '변화 없음' 이었다.
 *  · 엣지가 받기 전에 한쪽(OS)만 고쳐도 다른 쪽(iDRAC)의 승인까지 사라져 엣지가 행을 거부했다.
 * 이제 판정은 하나다: 비밀을 쓰는 쪽마다, 승인된(bindOk) 같은 엣지의 앞 행과 그 쪽 칸이 글자까지 같으면 승인을 잇고, 아니면 새 묶음(소유자 + OTP)이다.
 */
const EDGE_PARTS = [
  { uses: (r) => !!r.idracHost && !!r.idracCred, keys: ['idracHost', 'idracCred'] },
  { uses: (r) => !!r.osHost && (!!r.osCred || (!!r.osKey && lc(r.osKey) !== 'password')), keys: ['osHost', 'osPort', 'osCred', 'osUser', 'osKey'] },
];
export const edgeUsesSecret = (r = {}) => EDGE_PARTS.some((p) => p.uses(r));
export function edgeNeedsApproval(prev, next = {}) {
  return EDGE_PARTS.some((p) => p.uses(next) && !(prev?.bindOk === true && p.keys.every((k) => String(prev[k] ?? '') === String(next[k] ?? ''))));
}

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
 *  · 엣지 배포 행은 여기 오지 않는다(edgeNeedsApproval — 배포 행끼리 견준다).
 */
function bindNameDecision(o) {
  const { exOs, exIdr, osHost, osPort, idracHost, osCredRaw, osKeyRaw, idracCredRaw, usesOsAcc, usesKey, usesIdracAcc, nameOfAcc, nameOfKey, idrCopyName } = o;
  const keyPw = lc(osKeyRaw) === 'password';
  const indivUser = indivUserOf(osCredRaw);
  const refTok = (id, nameOf) => (id ? (lc(nameOf(id)) || `#${id}`) : '');
  let exTok = null; let exUser = 'root';
  if (exOs) {
    exUser = t(exOs.username) || 'root';
    exTok = { addr: addrKey(hostKeyOf(exOs.host), exOs.port, exUser), cred: refTok(exOs.credRef, nameOfAcc), key: refTok(exOs.keyRef, nameOfKey), osAuth: exOs.osAuth === 'password' ? 'password' : '' };
  }
  let osBinds = false;
  if (osHost) {
    const accTok = usesOsAcc ? lc(osCredRaw) : '';
    const user = indivUser || (usesOsAcc ? (exTok && exTok.cred === accTok ? exUser : `\u0001${accTok}`) : exUser);
    const next = {
      addr: addrKey(hostKeyOf(osHost), osPort, user),
      cred: usesOsAcc ? accTok : (osCredRaw ? '' : (osKeyRaw ? (exTok?.cred || '') : undefined)),
      key: usesKey ? lc(osKeyRaw) : (keyPw || osCredRaw ? '' : undefined),
      osAuth: osKeyRaw ? (keyPw ? 'password' : '') : (osCredRaw ? '' : undefined),
    };
    osBinds = bindDecision(exTok, next).binds;
  }
  let idrBinds = false;
  if (idracHost) {
    // 66회차 R66W-2: 중앙 등록부 항목 — 지금 주소는 **저장값의 키** · 새 주소는 등록이 저장할 꼴의 키(`idracKeyOf` — 'https:\\x' 는 'https://x' 와 같은 주소).
    //   바른 꼴로 저장된 값(65회차 뒤 등록)은 두 키가 같다 · 옛 판이 깨진 꼴로 저장한 항목('https://HTTPS://x' — 지금 접속처 'https')을 고치면 접속처가 실제로 바뀌므로 묶음(본인 OTP).
    //   66회차 R66W-3: 저장값의 키는 `savedCarryKey`(등록 저장 · 연결 시험과 같은 함수) — 겉모양만 다른 옛 저장값(경로 역빗금)은 지금 꼴이라 묶지 않는다.
    const ex = exIdr ? { addr: hostKeyOf(savedCarryKey(exIdr.host)), cred: lc(idrCopyName(exIdr.id)) } : null;
    idrBinds = bindDecision(ex, { addr: idracKeyOf(idracHost), cred: usesIdracAcc ? lc(idracCredRaw) : (idracCredRaw ? '' : undefined) }).binds;
  }
  return osBinds || idrBinds;
}

/** 판정 서명 — 분석과 적용 사이에 등록부 · 키 · 범위가 바뀌었는지(적용은 같은 파일을 다시 분석해 이 값이 같을 때만). */
export function analysisSig(rows = [], regGen = '') {
  const parts = rows.map((r) => `${r.line}|${r.action}|${r.code}|${r.via}|${r.agent}|${r.corp}|${(r.changes || []).join(',')}|${r.key}|${r.cred}|${(r.warnings || []).map((w) => w.code).join(',')}|${r.plan?.hidden ? 'h' : ''}`);
  // 반증 F12: 등록부 세대(mtime · 크기)도 넣는다 — 분석과 적용 사이에 다른 쓰기가 끼면 판정이 같아 보여도 409.
  return `${rows.length}-${crypto.createHash('sha256').update(parts.join('\n')).update(`\n#${String(regGen)}`).digest('hex').slice(0, 24)}`;
}

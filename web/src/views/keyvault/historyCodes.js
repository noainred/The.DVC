/**
 * keyvault/historyCodes.js — 변경 이력의 ‘안 됨’ 까닭: 감사 로그에는 거절 코드만 남는다(서버의 까닭 글은 싣지 않는다). 순수.
 *  · 접속 결과 코드는 있는 표를 쓴다(sshAccessText USE_CODE_TEXT · targetView resultText) — 여기에는 저장 · 지우기의 거절만 둔다. 모르는 코드는 원문 그대로 보인다.
 *  · 서버(server/src/keyvault · routes/api/keyVault.js)가 새 거절 코드를 내면 historyCodes.test.js 가 실패한다 — 여기에 한 줄 더한다.
 */
import { USE_CODE_TEXT } from '../sshAccessText.js';
import { resultText } from './targetView.js';

const DENY = Object.freeze({
  // 확인 로그인
  'verify-failed': '확인 로그인이 되지 않음', 'need-verify': '확인할 서버를 고르지 않음', 'cannot-verify': '확인 로그인을 할 수 없는 대상', 'usage-unknown': '이 계정을 쓰는 서버를 다 세지 못함', busy: '그 장비에 이미 접속하는 중', 'edge-delegated': '엣지가 수집하는 대상', 'edge-unknown': '담당 엣지를 알 수 없음', 'not-yet': '아직 지원하지 않는 자리', 'too-many-accounts': '한 번에 확인할 계정이 너무 많음', 'account-tampered': '저장된 계정이 바뀐 흔적',
  // 다시 물은 것 · 그 사이 바뀐 것
  moved: '그 사이 값이 바뀜', changed: '그 사이 값이 바뀜', slipped: '붙어 보는 사이 대상이 바뀜', 'key-changed': '암호화 키가 바뀜', 'confirm-losing': '계정이 없어지는 대상이 있어 다시 물음', 'confirm-password': '비밀번호를 한 번 더 물음', 'no-change': '바꿀 것이 없음',
  // 넣은 것이 맞지 않음
  'need-secret': '비밀번호 · 키 · 토큰을 넣지 않음', 'need-account': '대신 쓸 계정이 없음', 'bad-username': '계정 이름이 맞지 않음', 'bad-domain': '도메인이 맞지 않음', 'bad-password': '비밀번호가 맞지 않는 형식', 'bad-token': '토큰이 맞지 않는 형식', 'bad-auth': '이 구분이 받지 않는 인증 방식', 'bad-auths': '인증 방식이 맞지 않음', 'bad-base': '바탕이 맞지 않음', 'bad-kind': '구분이 맞지 않음', 'bad-corp': '법인이 맞지 않음', 'bad-group': '묶음이 맞지 않음', 'bad-features': '허용 기능이 맞지 않음', 'bad-date': '만료일이 맞지 않음', 'bad-name': '이름이 맞지 않음', 'bad-key': '키 글자가 맞지 않음', 'bad-ref': '대상이 맞지 않음', 'sealed-input': '암호문을 값으로 넣음', 'reserved-key': '이미 쓰는 말', 'dup-name': '같은 이름이 있음', 'dup-key': '같은 키가 있음', expired: '만료일이 지남', 'base-fixed': '바탕은 바꿀 수 없음', 'kind-mismatch': '구분과 대상의 OS 가 다름', 'too-many': '한도를 넘음', 'not-default': '기본 구분만 되는 일', 'not-shared': '공통으로 쓸 수 없는 계정',
  'key-missing': 'SSH 키를 찾지 못함', 'key-folder': '묶음에 쓸 수 없는 폴더의 키', 'key-ephemeral': '암호화 키를 저장하지 못함',
  // 대상 · 계정이 없거나 남아 있음
  'not-found': '찾지 못함', gone: '그 대상이 없어짐', 'kind-missing': '구분을 찾지 못함', 'no-own': '전용 계정이 없음', 'no-account': '계정이 없음', 'no-group': '묶음이 없는 구분', 'no-servers': '대상을 고르지 않음', exists: '이미 계정이 있음', 'in-use': '계정 · 대상이 남아 있음', 'auth-in-use': '그 인증 방식을 쓰는 계정이 있음', 'default-kind': '기본 구분은 지울 수 없음', 'not-removable': '계정 없이 둘 수 없는 장비', 'central-managed': '중앙이 관리하는 대역', 'inventory-pending': 'VM 목록을 아직 받지 못함',
  // 저장소
  'kv-unreadable': '키볼트 저장소를 읽지 못함', 'keyvault-unreadable': '키볼트 저장소를 읽지 못함', 'read-failed': '키볼트 저장소를 읽지 못함', 'db-corrupt': '키볼트 저장소가 손상됨', 'rows-lost': '키볼트 저장소의 줄이 사라짐', absent: '키볼트 저장소가 없음', locked: '키볼트 저장소가 잠겨 있음', 'db-readonly': '키볼트 저장소에 쓸 수 없음', 'keyvault-write-failed': '키볼트 저장소에 쓰지 못함', 'file-changed': '키볼트 저장소 파일이 바뀜', 'save-failed': '등록부에 쓰지 못함', 'seal-failed': '암호화하지 못함', 'secret-unreadable': '저장된 값을 열지 못함', partial: '일부만 저장됨',
  'registry-unreadable': '등록부를 읽지 못함', 'registry-refused': '등록부가 받지 않음', 'settings-unreadable': '설정 파일을 읽지 못함', 'state-unreadable': '접속 상태 파일을 읽지 못함', 'scan-ranges-unreadable': '스캔 대역을 읽지 못함', 'dc-unreadable': '법인 목록을 읽지 못함', 'view-failed': '목록을 만들지 못함',
  // 등록부 · 키 저장소가 그대로 넘기는 것(bmstor/registry.js · onboard/keyStore.js · idrac/scanRanges.js)
  'registry-write-failed': '등록부에 쓰지 못함', 'write-failed': '파일에 쓰지 못함', 'store-changed-outside': '키 저장소 파일이 바뀜', 'secrets-undecryptable': '저장된 값을 열지 못함', 'has-own': '전용 계정이 있는 서버', 'need-password': '비밀번호를 넣지 않음', 'bad-logon': '로그인 방식이 맞지 않음', 'bad-os': 'OS 가 맞지 않음', 'bad-folder': '키 폴더가 맞지 않음', 'key-retired': '퇴역한 SSH 키', 'key-unreadable': 'SSH 키를 열지 못함', 'key-tampered': 'SSH 키가 바뀐 흔적', 'fingerprint-changed': 'SSH 키가 바뀜', 'corp-locked': '법인이 관리하는 대역', switching: '법인 관리로 바꾸는 중인 대역',
  // 가져오기(importApply.js · importFile.js · importTest.js) — 행마다의 까닭(importPlan.js)은 이력에 남지 않는다
  shape: '칸이 모자란 줄이 있어 다시 물음', nothing: '넣을 행이 없음', 'hold-lost': '기다리던 계정을 열지 못함', 'only-others': '다른 대기를 기다리는 대상뿐임', 'no-near': '붙어 볼 대상이 없어짐', rejected: '거부된 계정', 'no-candidate': '먼저 붙어 볼 대상이 없음', unreadable: '대상을 읽지 못함', 'not-now': '지금 닿지 않음', 'holds-unreadable': '기다리는 계정을 읽지 못함', 'not-running': '도는 시험이 없음', running: '이미 시험하는 중', 'undo-failed': '되돌리지 못한 곳이 있음',
  'no-header': '머리글이 없는 파일', 'too-many-cols': '열이 너무 많은 파일', 'merged-header': '머리글이 병합된 파일', 'dup-header': '같은 머리글이 둘인 파일', 'missing-header': '필요한 머리글이 없는 파일', 'too-many-rows': '행이 너무 많은 파일', 'no-rows': '행이 없는 파일',
  'passwords-need-encryption': '암호화 저장이 꺼져 있음', SECRETS_POLICY_UNAVAILABLE: '자격증명 저장 방식을 읽지 못함', SECRETS_KEY_MISSING: '암호화 키가 없음',
});
/** 거절 코드의 글 — test 는 접속 시험의 결과(계정 탭의 칩과 같은 말). */
export function failText(code, { test = false } = {}) {
  const c = String(code || '').slice(0, 60); if (!c) return '';
  if (test) { const { chip } = resultText({ kind: c }); if (c === 'connect' || (chip !== '모름' && chip !== resultText({ kind: '?' }).chip)) return chip; }   // 표에 없는 코드는 ‘접속하지 못함’ 으로 온다 — 단정하지 않고 아래로
  return DENY[c] || USE_CODE_TEXT[c] || c;
}

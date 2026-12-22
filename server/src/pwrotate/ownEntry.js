/**
 * pwrotate/ownEntry.js — 저장 항목 하나가 '이 서버만의 저장 비밀번호' 로 접속하는가의 판정과 그 말(순수 · 외부 의존 없음).
 *
 * 73회차에 credsync.js 에서 옮겼다 — `credsync.js`(저장) · `unsaved.js`(저장하지 못한 서버의 다시 보기) · 엣지 워커가 같은 것을 쓰는데, credsync 는 ops 를 부르고 ops 는 unsaved 를 불러
 * 순환이 생겼다(`arch2579` ②-b). 여기에는 등록부 · 원장을 읽는 코드를 넣지 않는다.
 */
const lc = (v) => String(v ?? '').trim().toLowerCase();

export const SHARED_TEXT = Object.freeze({
  'shared-cred': '공통 계정으로 접속하는 서버 — 공통 계정의 저장 값은 바꾸지 않았습니다',
  'ssh-key': 'SSH 키로 접속하는 서버 — 저장 비밀번호가 없습니다',
  inherit: '계층 지정 계정을 물려받는 서버 — 물려받는 계정의 저장 값은 바꾸지 않았습니다',
  'addr-only': '주소만 등록한 서버 — 저장 비밀번호가 없습니다',
  'no-password': '저장 비밀번호가 없는 서버',
  'endpoint-moved': '회차를 만든 뒤 접속 주소나 장비가 바뀐 항목 — 새 비밀번호를 그 항목에 저장하지 않았습니다(값은 원장에 있습니다)',
});

/** 서버 등록부 항목이 '이 서버만의 저장 비밀번호' 가 아닌 사유 **코드**(없으면 ''). 순수 — 중앙 · 엣지가 같은 판정을 쓴다. */
export function bmSharedCode(sv, inheritActive) {
  if (!sv) return '';
  if (String(sv.credRef || '').trim()) return 'shared-cred';
  if (String(sv.keyRef || '').trim()) return 'ssh-key';
  if (inheritActive(sv)) return 'inherit';
  if (sv.addrOnly === true) return 'addr-only';
  if (!(typeof sv.password === 'string' && sv.password !== '')) return 'no-password';
  return '';
}

/**
 * 서버 등록부 항목이 '이 서버만의 저장 비밀번호' 로 접속하지 않는 이유(있으면 갱신하지 않는다). 없으면 ''.
 * 순수 — inheritActive 는 등록부의 판정을 그대로 받는다(사본을 만들지 않는다).
 */
export function bmSharedReason(sv, inheritActive) { const c = bmSharedCode(sv, inheritActive); return c ? SHARED_TEXT[c] : ''; }

/**
 * 저장 항목 하나를 이 계정의 새 값으로 갱신해도 되는가(순수 · 중앙 credsync 와 엣지 워커가 **같은 함수**) — 되면 '', 아니면 사유 코드.
 *  · 항목이 없으면 not-found · 저장된 계정 이름이 다르면 other-account · 그 서버만의 저장 비밀번호가 아니면 bmSharedCode 의 코드.
 * @param {object|null} sv 등록부 항목 · @param {string} account 바꾼 계정 · @param {{inheritActive?:Function, defaultUser?:string, shared?:boolean}} o shared=false 면 공유 판정을 건너뛴다(iDRAC 등록부)
 */
export function ownEntryCode(sv, account, { inheritActive = () => false, defaultUser = '', shared = true } = {}) {
  if (!sv) return 'not-found';
  if (lc(sv.username || defaultUser) !== lc(account)) return 'other-account';
  return shared ? bmSharedCode(sv, inheritActive) : '';
}

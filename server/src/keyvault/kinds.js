/**
 * keyvault/kinds.js — 키볼트의 **기본 구분 6개**(설계 docs/design/key-vault/README.md §4 · D14 · 순수 — 입출력 없음).
 *
 * 구분 = 종류 × OS. 키는 가져오기 파일 · 사용 기록 · 감사 기록이 가리키므로 바꾸지 않는다.
 *   store: 그 구분의 비밀을 지금 어디서 읽는가 — 'vault'(키볼트로 옮김) · 'legacy'(그 기능의 지금 저장소 그대로 — D1: 구분 하나씩 릴리스로 옮긴다).
 *   auths: 지금 코드가 실제로 붙는 인증 방식만(D19) — password · ssh-key · domain · token.
 */
export const KINDS = Object.freeze([
  { key: 'bm-linux', name: '베어메탈 Linux', family: 'bm', os: 'linux', auths: ['password', 'ssh-key'], store: 'vault', step: 1 },
  { key: 'bm-windows', name: '베어메탈 Windows', family: 'bm', os: 'windows', auths: ['password', 'domain'], store: 'vault', step: 1 },
  { key: 'vm-linux', name: 'VM Linux', family: 'vm', os: 'linux', auths: ['password'], store: 'legacy', step: 4 },
  { key: 'vm-windows', name: 'VM Windows', family: 'vm', os: 'windows', auths: ['password'], store: 'legacy', step: 4 },
  { key: 'idrac', name: 'iDRAC', family: 'idrac', os: '', auths: ['password'], store: 'legacy', step: 5 },
  { key: 'network', name: '네트워크 장비', family: 'network', os: '', auths: ['password', 'token'], store: 'legacy', step: 6 },
].map((k) => Object.freeze({ ...k, auths: Object.freeze(k.auths) })));

/** 물리 서버의 기본 구분 — OS 종류를 정하지 않은 서버는 SSH 로 붙으므로 Linux 쪽이다(refs.effectiveAccountOf 와 같은 규칙). */
export const bmKindOf = (server = {}) => (server?.os === 'windows' ? 'bm-windows' : 'bm-linux');

/** 물려받은 계정인가(서버에 직접 정한 것이 아니라 — 사용자 구분 · 묶음 · 기본 구분). 출처 글자를 곳곳에서 따로 견주지 않는다(접속 판정 refs · 일괄 비밀번호 변경이 함께 쓴다). */
const INHERITED = new Set(['kind', 'os', 'corp', 'base']);
export const isInherited = (source) => INHERITED.has(source);

/**
 * 원장 id(정기 보고 3절 백업 원장의 법인 · VM id — 반증 16 · 17회차, 사용자 결정 '원장 id = 원래 id').
 *
 * - 원장에 **그대로 쌓을 수 있는 id 는 그대로** 쓴다(다듬지 않는다 — 14~16회차 결함은 모두 원장이 id 를 다듬어(제어 문자 → 공백 · trim · 128자)
 *   원래 id 와 갈린 데서 나왔다). 등록부 API(`vcenter/registry.js normalize`)가 받는 id(앞뒤 공백 · 제어 문자 0~31 · 짝 없는 서로게이트 · 128자 넘음 ·
 *   `LEDGER_KEY_PREFIX` 로 시작 — 모두 거부)는 전부 그대로다.
 * - 그대로 쌓을 수 없는 id(손으로 고친 파일 · 3.86 이 받은 짝 없는 서로게이트 id(반증 18회차 O1 정정 — 17회차까지 '손으로 고친 파일에서만' 이라 적었다) —
 *   NUL: node:sqlite 는 NUL 에서 글자를 자른다(실측) · 짝 없는 서로게이트: UTF-8 로 U+FFFD 가 된다 · ID_MAX 넘음 · 예약 머리말로 시작)는
 *   **겹칠 수 없는 해시 키**(`LEDGER_KEY_PREFIX` + 원래 글자 단위의 sha256 앞 32자)로 쌓는다.
 *   U+FFFD 로 바꾸면 U+FFFD 를 보통 글자로 쓴 다른 id 와 한 법인이 되어 범위 계정에 다른 법인 값이 보였다(반증 17회차 S1).
 *   그대로 쌓는 id 는 머리말로 시작할 수 없고 해시 키는 늘 머리말로 시작하므로 두 갈래가 겹치지 않는다. 해시 키는 원래 id 와 달라 범위 판본 · 이름과
 *   잇지 못한다(합쳐지지는 않는다 — 전체 범위 계정에만 이름 없는 법인으로 보인다).
 * - 멱등이 아니다(해시 키는 머리말로 시작해 다시 해시된다) — **원래 id 에 한 번만** 쓸 것(원장 꼴 값에 다시 쓰지 말 것).
 */
import { createHash } from 'node:crypto';

export const LEDGER_ID_MAX = 512;
export const LEDGER_KEY_PREFIX = '!id-sha256:';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** 짝 없는 서로게이트가 없는가(String.prototype.isWellFormed — 없는 런타임은 선형 정규식). */
export const wellFormed = (s) => (typeof s.isWellFormed === 'function' ? s.isWellFormed() : !LONE_SURROGATE.test(s));

/** 원장에 그대로 쌓아 그대로 읽을 수 있는 id 인가(빈 글자는 호출하는 쪽이 거른다). */
export const ledgerStorableId = (s) => typeof s === 'string' && s.length <= LEDGER_ID_MAX && !s.includes('\u0000') && wellFormed(s) && !s.startsWith(LEDGER_KEY_PREFIX);

/** 원래 id → 원장 id(그대로 · 아니면 겹칠 수 없는 해시 키). */
export function ledgerId(v) {
  const s = String(v ?? '');
  if (ledgerStorableId(s)) return s;
  return LEDGER_KEY_PREFIX + createHash('sha256').update(s, 'utf16le').digest('hex').slice(0, 32);
}

/**
 * 릴리스 3.86 까지 원장이 쓴 키(제어 문자 · DEL → 공백 · 앞뒤 공백 제거 · 128자) — **업그레이드 뒤 옛 줄을 알아보는 데만** 쓴다(반증 18회차 F1 · 사용자 결정
 *   '다시 넣기 막기 + 그날 확인 불가'). 원래 id 에 쓴다(원장 id 에 쓰면 해시 키가 옛 키와 갈린다). 새 원장 키로 쓰지 말 것.
 */
export const legacyLedgerKey = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 128);

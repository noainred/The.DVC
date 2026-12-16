/**
 * pwrotate/vault.js — 관리자 비밀번호 값의 **항상 암호화** 봉인(설계 §4-2 E1·E2·E4).
 *
 * 왜 `secretVault` 를 그대로 쓰지 않나(코드 근거 — security/secretVault.js):
 *  · 저장 정책의 기본값이 **평문**이고, 평문 모드에서 `sealSecret` 은 값을 그대로 돌려준다 → 여기서는 정책을 명시해 부른다(전역 설정과 무관).
 *  · `sealSecretsDeep` 은 필드 이름이 맞는 문자열만 봉인한다 → 여기서는 **값 하나씩 직접** 봉인한다(이름 대조에 기대지 않는다).
 *  · `openSecret` 은 복호 실패를 빈 문자열로 돌려준다 → 여기서는 실패를 **실패로** 돌려준다(빈 값으로 다시 저장하면 암호문을 덮어써 영구 손실).
 *  · 키 파일을 쓰지 못하면 메모리 임시 키로 돈다 → `keyReady()` 가 아니면 저장을 막는다(재시작 뒤 8,000대 값을 못 연다).
 *
 * ⚠ 이 기능의 저장소(pwrotate.db)는 `SECRET_FILES` 에 등록하지 않는다 — 관리 화면의 '암호화 → 평문' 전환이 원장을 풀어 쓰지 않게(E3).
 */
import crypto from 'node:crypto';
import { sealSecret, openSecret, isSealed, decryptFailureCount, secretsKeyStatus } from '../security/secretVault.js';

/** 전역 정책과 무관한 고정 정책. level 2 = AES-256-GCM · scrypt N=2^15(모듈의 '기본 권장'). */
const ALWAYS = Object.freeze({ mode: 'encrypted', level: 2 });

export class VaultError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** 평문 → 암호문. 봉인되지 않은 값을 돌려주는 경로가 없다(안 되면 던진다). */
export function sealAlways(plain) {
  if (typeof plain !== 'string' || plain === '') throw new VaultError('PW_EMPTY', '봉인할 값이 없습니다');
  // 봉인 형식처럼 생긴 평문은 sealSecret 이 '이미 봉인됨' 으로 보고 그대로 돌려준다 — 평문 저장이 되므로 받지 않는다.
  if (isSealed(plain)) throw new VaultError('PW_LOOKS_SEALED', '이 값은 저장할 수 없는 형식입니다(봉인 표지로 시작)');
  const out = sealSecret(plain, ALWAYS);
  if (!isSealed(out) || out === plain) throw new VaultError('PW_SEAL_FAILED', '값을 암호화하지 못했습니다 — 저장하지 않았습니다');
  return out;
}

/**
 * 암호문 → 평문. 실패는 `{ok:false}` — 빈 문자열로 바꾸지 않는다(못 읽은 값은 '없음' 이 아니다).
 * @returns {{ok:true, value:string}|{ok:false, reason:'empty'|'not-sealed'|'unreadable'}}
 */
export function openStrict(sealed) {
  if (sealed == null || sealed === '') return { ok: false, reason: 'empty' };
  if (!isSealed(sealed)) return { ok: false, reason: 'not-sealed' };
  const before = decryptFailureCount();
  const v = openSecret(sealed);             // 동기 — 사이에 다른 복호가 끼지 않는다
  if (decryptFailureCount() !== before || typeof v !== 'string' || v === '') return { ok: false, reason: 'unreadable' };
  return { ok: true, value: v };
}

/**
 * 저장을 시작해도 되는가 — 키가 디스크(또는 환경 변수)에 있고, 방금 봉인한 값을 다시 열 수 있는가.
 * @returns {{ok:true, source:string}|{ok:false, reason:string}}
 */
export function keyReady() {
  let st;
  try { st = secretsKeyStatus(); } catch { return { ok: false, reason: '암호화 키 상태를 읽지 못했습니다' }; }
  if (!st.durable) return { ok: false, reason: '암호화 키를 디스크에 저장하지 못해 메모리 임시 키로 동작 중입니다 — 이 상태로 저장한 값은 재시작 뒤 열 수 없어 저장을 막았습니다(설정 폴더 쓰기 권한 또는 키 주입을 확인하세요)' };
  try {
    const probe = crypto.randomBytes(18).toString('base64url');
    const back = openStrict(sealAlways(probe));
    if (!back.ok || back.value !== probe) return { ok: false, reason: '암호화 왕복 확인에 실패했습니다 — 저장하지 않습니다' };
  } catch (e) { return { ok: false, reason: `암호화 확인 실패(${e.code || 'error'})` }; }
  return { ok: true, source: st.source };
}

/** 저장 직전 확인 — 암호문이 아니면 던진다(평문이 DB 에 들어가는 길을 한 곳에서 막는다). */
export function assertSealed(v) {
  if (!isSealed(v)) throw new VaultError('PW_NOT_SEALED', '암호화되지 않은 값은 저장하지 않습니다');
  return v;
}

export { isSealed };

/**
 * pwrotate/acctHold.js — OS 보안 게스트 계정 장부(`ossec/acctGate.js` — 포탈 프로세스마다 하나 · 일곱 도구가 함께 쓰는 계정 잠금 방지)와 이 기능이 만나는 곳 두 가지.
 *
 *  ① 로그인 전에 장부를 본다(17회차 사용자 결정 P-1 '끊김만 봄'): 게스트 작업(`chGuest.js`) · SSH(`chSsh.js`) 로그온을 보내기 **전에** 그 계정 키(이름 · 값 —
 *     장부의 키는 표기와 무관한 이름 + 비밀번호)의 끊김 · 식힘을 `acctBlockOf` 로 보고, 막혔으면 **보내지 않는다**(통로가 login 'held' 로 돌려준다).
 *     · 읽기 전용 — 장부에 거부 · 통함을 넘기지 않는다(pwrotate 의 실패는 pwrotate 의 시도 예산 · 차단기가 센다). 보내지 않은 후보는 시도 기록 · 거부 셈에 들지 않는다.
 *     · 대상 상태는 '닿지 못함'(사유 `acct-held` — 시도하지 않았다 · 다시 대기로 돌릴 수 있다) · 검증이면 '검증 대기'. '후보 불일치' · '변경 거절' 로 세지 않는다.
 *     · 게스트 통로는 그 VM 의 vCenter 만 멈춤(vc-stop)도 본다. SSH 통로(물리 서버)는 계정 단위만 본다 — 그 서버의 vcenterId 는 법인 표시이고, 장부의 vCenter 멈춤은 그 vCenter 의 VM 들이 거부한 일이다.
 *     · 장부는 **이 프로세스의 것**이다: 법인 엣지가 도는 묶음은 엣지 프로세스의 장부(그 엣지가 수집하는 VM 의 로그온을 센 장부)를 본다. 중앙 장부의 끊김은 엣지 묶음에 가지 않는다.
 *     · 장부는 메모리다 — 재시작 뒤에는 끊김을 모른다(사용자 결정 3 과 같은 한계 — pwrotate 의 시도 예산 · 차단기는 그대로 돈다).
 *  ② 비밀번호를 바꾼 VM 은 옛 키의 확인 후보에서 뺀다(반증 R16-M2 ① — 메인 결정): `forgetVm`. 부르는 곳은 credsync(저장 계정을 VM 전용 칸으로 옮길 때 · 공용 값을 바꿀 때)와
 *     exec.js(검증된 VM 계정 — 저장 계정 갱신이 꺼져 있어도 · 엣지에서도). 그 VM 은 옛 값을 거부한다 — 낡은 후보로 확인하면 맞는 계정이 포탈 전체에서 굳게 끊겼다.
 *
 * 값(비밀번호)은 이 호출의 메모리에서만 쓴다 — 반환 · 로그 · 메모에 싣지 않는다(장부 키는 장부 안의 해시다).
 */
import { acctBlockOf, forgetVm } from '../ossec/acctGate.js';

/** 대상 · 계정 사유 코드(classify.REASONS 에 문구). */
export const HELD_REASON = 'acct-held';
/** 장부가 막은 갈래(acctGate.acctBlockOf 의 why — 엣지 회신 정제가 이 목록으로 거른다). */
export const HELD_WHY = Object.freeze(['acct-cut', 'acct-cool', 'vc-stop']);
const UNTIL_MAX = 86_400_000;   // 식힘은 분 단위다 — 엣지가 보낸 '풀리는 시각' 이 하루 넘게 앞이면 버린다(정제)

/**
 * 그 계정 키가 장부에서 막혔나 — 막혔으면 `{ why, until }`(until: 풀리는 시각 ms · 굳은 끊김은 null), 아니면 null. 던지지 않는다.
 * @param {string} account 로그인에 쓸 계정 이름(원래 표기) @param {string} password 그 값 @param {{vcId?: string|null}} [o] 게스트 통로만 — 그 VM 의 vCenter
 */
export function heldOf(account, password, { vcId = null } = {}) {
  try {
    if (typeof account !== 'string' || !account || typeof password !== 'string') return null;
    const b = acctBlockOf({ username: account, password }, vcId != null && vcId !== '' ? { vcId: String(vcId) } : {});
    if (!b || !HELD_WHY.includes(b.why)) return null;
    return { why: b.why, until: Number.isFinite(b.until) ? b.until : null };
  } catch { return null; }
}

/** 엣지 회신의 held 칸 정제(순수) — 아는 갈래 · 수만. 모양이 아니면 null. */
export function cleanHeld(v, now = Date.now()) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !HELD_WHY.includes(v.why)) return null;
  const u = Number.isFinite(v.until) && v.until > 0 && v.until < now + UNTIL_MAX ? Math.round(v.until) : null;
  return { why: v.why, until: v.why === 'acct-cut' ? null : u };
}

/** 대상 메모 한 조각(고정 문구 + 풀리는 시각 — 값 · 계정 이름 없음). held 가 없으면 ''. */
export function heldNote(h) {
  const c = cleanHeld(h, Number.POSITIVE_INFINITY);
  if (!c) return '';
  const at = c.until ? ` — ${new Date(c.until).toISOString().slice(0, 16)}Z 뒤 풀림` : '';
  if (c.why === 'acct-cut') return '게스트 계정 장부: 그 계정이 끊겨 있음(통했던 VM 으로 확인해도 거부 · 또는 어디서도 통하지 않음 — 기다려도 풀리지 않습니다)';
  if (c.why === 'vc-stop') return `게스트 계정 장부: 이 vCenter 에서 그 계정이 멈춰 있음${at}`;
  return `게스트 계정 장부: 그 계정이 식힘 중${at}`;
}

/**
 * 비밀번호가 바뀐 VM 을 옛 키들의 확인 후보에서 뺀다(장부 메모리만 · 던지지 않는다). 새 값과 같은 옛 값은 보지 않는다(그 키로는 그 VM 이 아직 통한다).
 * @param {{username?: string, password?: string}[]} olds 바꾸기 **전** 계정들(저장 계정 · 이 회차의 후보 값) @param {string} vcId @param {string} vmId 스냅샷 VM id
 * @param {string} newValue 검증된 새 값 @returns {number} 후보에서 뺀 키 수
 */
export function forgetOldKeys(olds, vcId, vmId, newValue) {
  let n = 0;
  const seen = new Set();
  for (const c of Array.isArray(olds) ? olds : []) {
    try {
      if (!c || typeof c.username !== 'string' || !c.username || typeof c.password !== 'string' || c.password === newValue) continue;
      const k = `${c.username.toLowerCase()}\u0000${c.password}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (forgetVm({ username: c.username, password: c.password }, vcId, vmId)) n += 1;
    } catch { /* 장부 오류는 이 기능을 멈추지 않는다 */ }
  }
  return n;
}

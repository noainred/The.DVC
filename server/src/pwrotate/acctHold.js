/**
 * pwrotate/acctHold.js — OS 보안 게스트 계정 장부(`ossec/acctGate.js` — 포탈 프로세스마다 하나 · 일곱 도구가 함께 쓰는 계정 잠금 방지)와 이 기능이 만나는 곳 두 가지.
 *
 *  ① 로그인 전에 장부를 본다(17회차 사용자 결정 P-1 '끊김만 봄'): 게스트 작업(`chGuest.js`) · SSH(`chSsh.js`) 로그온을 보내기 **전에** 그 계정 키(이름 · 값 —
 *     장부의 키는 표기와 무관한 이름 + 비밀번호)의 끊김 · 식힘을 `acctBlockOf` 로 보고, 막혔으면 **보내지 않는다**(통로가 login 'held' 로 돌려준다).
 *     · 읽기 전용이었다(17회차) — 19회차부터 아래 ①' 의 두 경우만 장부에 결과를 넘긴다. 보내지 않은 후보는 시도 기록 · 거부 셈에 들지 않는다.
 *     · 대상 상태는 '닿지 못함'(사유 `acct-held` — 시도하지 않았다 · 다시 대기로 돌릴 수 있다) · 검증이면 '검증 대기'. '후보 불일치' · '변경 거절' 로 세지 않는다.
 *     · 게스트 통로는 그 VM 의 vCenter 만 멈춤(vc-stop)도 본다. SSH 통로(물리 서버)는 계정 단위만 본다 — 그 서버의 vcenterId 는 법인 표시이고, 장부의 vCenter 멈춤은 그 vCenter 의 VM 들이 거부한 일이다.
 *     · 장부는 **이 프로세스의 것**이다: 법인 엣지가 도는 묶음은 엣지 프로세스의 장부(그 엣지가 수집하는 VM 의 로그온을 센 장부)를 본다. 중앙 장부의 끊김은 엣지 묶음에 가지 않는다.
 *     · 장부는 메모리다 — 재시작 뒤에는 끊김을 모른다(사용자 결정 3 과 같은 한계 — pwrotate 의 시도 예산 · 차단기는 그대로 돈다).
 *  ①' 19회차(반증 R18-M1 — 메인 판단 '사람이 시작하는 실행은 장부의 수동 실행 규칙'): 통로는 `holdGate` 로 묻고 보냈으면 결과를 알린다(장부 acctOutsideTry · acctOutsideTold).
 *     · 굳은 끊김(acct-cut)도 식힘이 지났으면 **실행(pass — 회차의 한 실행) 하나에 그 키로 한 번** 보낸다 — 거부면 장부가 세고 다시 끊김 · 그 실행의 나머지는 held ·
 *       통하면 끊김이 풀린다. 같은 키의 다른 대상은 그 한 번의 결과를 기다린 뒤 다시 본다.
 *     · 변경을 보낸 뒤 그 새 값의 확인(`afterSend: true` — 원장 선기록 sent 인 그 대상 · 그 계정의 그 값)은 막지 않고 결과만 알린다(통함 · 거부).
 *     · 그 밖의 로그인은 예전 그대로 읽기만(장부에 넘기지 않는다 — pwrotate 의 실패는 pwrotate 의 시도 예산 · 차단기가 센다).
 *  ② 비밀번호를 바꾼 VM 은 옛 키의 확인 후보에서 뺀다(반증 R16-M2 ① — 메인 결정): `forgetVm`. 부르는 곳은 credsync(저장 계정을 VM 전용 칸으로 옮길 때 · 공용 값을 바꿀 때)와
 *     exec.js(검증된 VM 계정 — 저장 계정 갱신이 꺼져 있어도 · 엣지에서도). 그 VM 은 옛 값을 거부한다 — 낡은 후보로 확인하면 맞는 계정이 포탈 전체에서 굳게 끊겼다.
 *
 * 값(비밀번호)은 이 호출의 메모리에서만 쓴다 — 반환 · 로그 · 메모에 싣지 않는다(장부 키는 장부 안의 해시다).
 */
import { acctBlockOf, acctOutsideTry, acctOutsideTold, forgetVm } from '../ossec/acctGate.js';

/** 대상 · 계정 사유 코드(classify.REASONS 에 문구). */
export const HELD_REASON = 'acct-held';
/** 장부가 막은 갈래(acctGate.acctBlockOf 의 why — 엣지 회신 정제가 이 목록으로 거른다). */
export const HELD_WHY = Object.freeze(['acct-cut', 'acct-cut-auto', 'acct-cool', 'vc-stop']);   // acct-cut-auto — 20회차(R20-L5): 주기 재검증(자동)은 굳은 끊김 키로 보내지 않는다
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

/** 통로가 알리는 결과(장부 acctOutsideTold) — ok 받아들여짐 · reject 실패 로그온 · sent 보냈는데 판정 못 함 · none 보내지 않음. */
const TOLD = new Set(['ok', 'reject', 'sent', 'none']);
/**
 * 19회차(반증 R18-M1): 로그인 **전에** 장부에 묻는다 — 막혔으면 `{ held }`(보내지 않는다 — 통로가 login 'held' 로 돌려준다) · 아니면 `{ held: null, told }`.
 * 통로는 로그인을 끝낸 뒤 반드시 `told(결과)` 를 부른다(한 번만 듣는다 — 뒤의 부름은 무시 · 장부가 결과를 기다리지 않는 로그인이면 아무것도 하지 않는다). 던지지 않는다.
 * @param {string} account 로그인에 쓸 계정 이름(원래 표기) @param {string} password 그 값
 * @param {{ vcId?: string|null, pass?: string|null, afterSend?: boolean, periodic?: boolean, signal?: AbortSignal|null }} [o]
 *   vcId — 게스트 통로만(그 VM 의 vCenter) · pass — 이 실행의 표지(엔진이 넘김 — 없으면 시간 경계만) · afterSend — 변경을 보낸 뒤 그 새 값의 확인 ·
 *   periodic — 사람이 누르지 않은 실행(주기 재검증 — 20회차 R20-L5 · 사용자 결정 '자동은 보내지 않음': 굳은 끊김 키면 보내지 않음 · 장부의 주기 규칙과 같다) · signal — 대상 시한(기다림을 끊는다)
 * @returns {Promise<{ held: null|{why: string, until: number|null}, told: (verdict: 'ok'|'reject'|'sent'|'none') => void }>}
 */
export async function holdGate(account, password, { vcId = null, pass = null, afterSend = false, periodic = false, signal = null } = {}) {
  const none = { held: null, told: () => {} };
  try {
    if (typeof account !== 'string' || !account || typeof password !== 'string') return none;
    const r = await acctOutsideTry({ username: account, password }, { vcId: vcId != null && vcId !== '' ? String(vcId) : null, pass, afterSend: afterSend === true, periodic: periodic === true, signal });
    if (!r?.go) return HELD_WHY.includes(r?.why) ? { held: { why: r.why, until: Number.isFinite(r.until) ? r.until : null }, told: () => {} } : none;
    if (!r.ticket) return none;
    let once = false;
    return { held: null, told: (v) => { if (once) return; once = true; acctOutsideTold(r.ticket, TOLD.has(v) ? v : 'none'); } };
  } catch { return none; }
}

/** 엣지 회신의 held 칸 정제(순수) — 아는 갈래 · 수만. 모양이 아니면 null. */
export function cleanHeld(v, now = Date.now()) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !HELD_WHY.includes(v.why)) return null;
  const u = Number.isFinite(v.until) && v.until > 0 && v.until < now + UNTIL_MAX ? Math.round(v.until) : null;
  return { why: v.why, until: u };   // 19회차: 굳은 끊김도 '한 번을 넣을 수 있는 시각' 을 싣는다(식힘 안 · 없으면 null — 그 실행은 한 번을 씀)
}

/** 대상 메모 한 조각(고정 문구 + 풀리는 시각 — 값 · 계정 이름 없음). held 가 없으면 ''. */
export function heldNote(h) {
  const c = cleanHeld(h, Number.POSITIVE_INFINITY);
  if (!c) return '';
  const at = c.until ? ` — ${new Date(c.until).toISOString().slice(0, 16)}Z 뒤 풀림` : '';
  // 19회차(반증 R18-M1): 갈래마다 푸는 길을 말한다(예전 acct-cut 은 '기다려도 풀리지 않습니다' 뿐이었다 — 사유 문구와 맞지 않았고 푸는 길이 없었다)
  // 20회차(반증 R20-L1): 글 안에 가운뎃점(' · ')을 쓰지 않는다 — 대상 메모는 조각을 ' · ' 로 잇고 떼기도 그 글자로 쪼갠다(조각이 남아 쌓였다 · runner isPreMemo · 재검증 메모)
  if (c.why === 'acct-cut') {
    return c.until
      ? `게스트 계정 장부: 그 계정(이름과 값)이 끊겨 있음 — ${new Date(c.until).toISOString().slice(0, 16)}Z 뒤부터 실행마다 그 값으로 한 번 시도합니다(통하면 풀림, 거부면 그 실행의 남은 서버에는 보내지 않음)`
      : '게스트 계정 장부: 그 계정(이름과 값)이 끊겨 있어 이 실행은 그 값으로 한 번만 시도합니다(거부, 결과 모름, 다른 서버가 시도 중) — 식힘이 지난 뒤 다음 실행이 한 번 더 시도합니다(저장 계정을 고쳤다면 옛 값입니다)';
  }
  if (c.why === 'acct-cut-auto') return '게스트 계정 장부: 그 계정(이름과 값)이 끊겨 있어 주기 재검증은 그 값으로 보내지 않습니다 — 사람이 검증을 누르면 식힘이 지난 뒤 한 번 시도합니다(통하면 풀림)';
  if (c.why === 'vc-stop') return `게스트 계정 장부: 이 vCenter 에서 그 계정이 멈춰 있음${at} — 다른 vCenter 는 막지 않음, 그 뒤 다시 대기로 돌리거나 검증을 다시 돌리세요`;
  return `게스트 계정 장부: 그 계정이 식힘 중${at} — 그 뒤 다시 대기로 돌리거나 검증을 다시 돌리세요`;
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

/**
 * util/sendGuard.js — 비밀을 보내기 **바로 앞에서** ‘아직 보내도 되는가’(maySend)를 묻는다.
 *  판정과 전송 사이에는 연결 · 키 교환 · TLS 가 있다(왕복 1초인 곳이면 몇 초). 앞에서 한 번 묻는 것만으로는 그 사이에 바뀐 것을 놓친다 —
 *  키볼트의 접속 시험이 새로 가져온 대상에 옛 비밀번호를 보냈다(재현: 확인 → 새 값 저장 → 옛 값 전송 · keyvaultImportSendGuard.test.js).
 *  · 묻는 자리: SSH 는 인증 방식을 고르는 틱과 keyboard-interactive 의 답 앞(proxy/sshExec.js — 키는 공개키를 내미는 틱이고, 그 뒤의 서명 앞에서는 묻지 못한다) ·
 *    WinRM 은 AUTHENTICATE 앞(winrm/client.js) · VM 은 게스트 확인 호출 앞(guestops onAsk) · HTTP 는 연결이 선 뒤 요청을 쓰기 직전(아래 guardSend).
 *  · 문(sendGate)은 **로그인 한 번에 하나**다. 한 번도 보내지 않고 멈춘 것(withheld)만 ‘보내지 않았다’ 이다 — 거부도 ‘닿지 않음’ 도 아니고 시도로 세지 않는다.
 *    한 번 나간 뒤에 멈춘 것(halted — 세션 만들기가 404 라 Basic 으로 다시 보내려던 때 · 서버가 답을 두 번 물은 때)은 거부였을 수 있다: ‘보낸 뒤 답을 모름’(passwordSent)으로 간다(재현 — 보냈는데 ‘보내지 않았다’ 고 했다).
 */
const WITHHELD = 'SECRET_WITHHELD'; const HALTED = 'SECRET_HALTED';
export class SecretWithheldError extends Error {
  constructor(sent = false) { super(sent ? '비밀번호를 보낸 뒤 결과를 알기 전에 멈췄습니다 — 다시 보내지 않았습니다.' : '보내기 직전에 멈췄습니다 — 비밀번호를 보내지 않았습니다.'); this.name = 'SecretWithheldError'; this.code = sent ? HALTED : WITHHELD; }
}
/** 감싼 오류(fetch 의 cause)까지 본다. */
const has = (e, code) => { for (let x = e, i = 0; x && typeof x === 'object' && i < 6; x = x.cause, i += 1) if (x.code === code) return true; return false; };
/** 한 번도 보내지 않고 멈췄다. */
export const isWithheld = (e) => has(e, WITHHELD);
/** 결과에 붙일 표지 — 보내지 않고 멈춤 {withheld} · 보낸 뒤 멈춤 {passwordSent} · 그 밖 {}. */
export const heldMark = (e) => (isWithheld(e) ? { withheld: true } : has(e, HALTED) ? { passwordSent: true } : {});
/**
 * 로그인 한 번의 문. maySend 도 onSent 도 함수가 아니면 null(언제나 보낸다 — 예전 그대로). ask() 는 아니라면 던진다 — 판정하다 던져도 보내지 않는다(모르는 채로 비밀을 내보내지 않는다).
 * @param {(() => boolean)|null} maySend @param {{first?:boolean, onSent?:(() => void)|null}} o onSent — 비밀을 싣기 바로 앞에서 부른다(secretLog.sent) · first — 처음 보낼 때만 묻는다(통한 뒤의 요청마다 같은 토큰을 싣는 곳 — 중간에 끊으면 통했는지를 모르게 된다)
 */
export function sendGate(maySend, { first = false, onSent = null } = {}) {
  const asks = typeof maySend === 'function'; const tells = typeof onSent === 'function'; if (!asks && !tells) return null; let sent = false;
  return { ask() { if (first && sent) return; if (asks) { let ok = false; try { ok = !!maySend(); } catch { ok = false; } if (!ok) throw new SecretWithheldError(sent); } sent = true; if (tells) onSent(); } };
}
/**
 * 로그인 한 번의 기록 — 비밀번호를 실은 뒤 **맞는지를 듣지 못했는가**. 거부하면서 답하지 않는 장비가 있고 시한은 답보다 먼저 올 수 있어, 그때는 ‘닿지 않음’ 이 아니라 ‘보낸 뒤 답을 모름’ 이다
 *   (재현: iDRAC · CVP · SAN 이 비밀번호를 받고 답하지 않자 ‘접속하지 못함’ 으로 읽어, 한 번 누를 때 같은 값이 세 대로 나갔다).
 *   · sent — 비밀번호를 실을 때마다(문의 onSent · SSH 는 onPasswordSent). settled — 답을 들었다: 통함 · 거부 · 그 주소가 없음(404 · 405 · 501 — 비밀번호를 보지 않았다). 바쁨(5xx · 429) · 다른 곳으로 옮김 · 토큰 없는 2xx 는 답이 아니다.
 *   · 오류만 보고는 알 수 없다: 시한(withDeadline)은 안쪽의 오류를 제 문구로 바꿔 던지고, 끊김의 오류에는 비밀번호를 실은 요청이었는지가 없다 — 그래서 결과를 만드는 쪽이 기록을 만들어 넘기고 mark() 를 읽는다.
 */
export function secretLog() { let open = false; return { sent() { open = true; }, settled() { open = false; }, mark: () => (open ? { passwordSent: true } : {}) }; }
/** 그 주소가 없다 — 비밀번호를 보지 않았다(501 은 5xx 이지만 ‘바쁨’ 이 아니다). */
export const NO_ADDR = Object.freeze([404, 405, 501]);
/** 비밀을 실은 요청의 응답이 답인가 — 통함(2xx) · 거부(401 · 403) · 그 주소가 없음만. 나머지(400 · 408 · 409 · 423 · 429 · 5xx · 3xx …)는 맞는지를 말하지 않는다. 세션 만들기의 2xx 는 토큰이 있어야 통한 것이다(부르는 쪽이 본다). */
export const isAnswer = (status) => (status >= 200 && status < 300) || status === 401 || status === 403 || NO_ADDR.includes(status);
/** fetch 의 dispatcher 를 감싼다 — undici 가 연결된 소켓에 요청을 쓰기 직전에 부르는 자리(onConnect · 새 판은 onRequestStart)에서 묻고, 아니면 쓰지 않고 끊는다(util/notSent.js fetchMarked 와 같은 자리). */
export function guardSend(dispatcher, gate) {
  if (!gate) return dispatcher;
  const ask = (abort) => { try { gate.ask(); } catch (e) { abort(e); } };
  const hook = (h) => {
    const w = Object.create(h);
    if (typeof h.onConnect === 'function') w.onConnect = (abort, ...a) => { h.onConnect(abort, ...a); ask(abort); };
    if (typeof h.onRequestStart === 'function') w.onRequestStart = (ctl, ...a) => { h.onRequestStart(ctl, ...a); ask((e) => ctl.abort(e)); };
    return w;
  };
  return { dispatch: (o, h) => dispatcher.dispatch(o, hook(h)) };
}

/**
 * util/notSent.js — 전송 오류가 ‘요청이 장비에 나가지 않은 것이 분명한’ 오류인가.
 *  연결을 만들다 실패한 것(이름을 못 찾음 · 길이 없음 · 거절 · 연결 시한 · TLS 가 서기 전에 끊김 · 인증서를 믿지 못함)만 그렇다. 그 밖(응답 시한 · 붙은 뒤의 끊김)은 보냈을 수 있다 —
 *  변경 요청이면 ‘결과 모름’ 이고(onefs/exec.js), 비밀번호면 거부하면서 끊는 장비가 있으므로 자동으로 다시 보내지 않는다(pwrotate — ledger.autoHold).
 *  · 근거는 **연결을 만드는 쪽의 표지**가 먼저다(`markNotSent` — security/tlsTrust.js 의 접속 함수가 요청을 싣기 전에 난 오류에 단다). 같은 ECONNRESET 도 TLS 도중이면 보내지 않은 것이고 답을
 *    기다리다 끊긴 것이면 보낸 것이라, 코드만으로는 가를 수 없다(재현 — 재시작 중인 iDRAC 이 정상으로 돌아온 뒤에도 주기 재검증에서 계속 빠졌다). 코드 목록은 표지가 없는 접속기용이다.
 */
import { nameNotResolved } from './ssrfLookup.js';

export const NOT_SENT_NET_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'EHOSTDOWN', 'ENETUNREACH', 'ENETDOWN', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'ESSRFBLOCKED',
  'ERR_TLS_PEER_UNTRUSTED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']);
/** TLS 협상이 끝나기 전에 끝난 것(요청은 협상 뒤에야 나간다) — 상대가 그냥 끊음(Node 의 고정 문구) · 평문 포트 · 맞는 판본이나 암호 묶음이 없음(OpenSSL — 실제 서버로 이름을 봤다). */
const TLS_CUT = 'before secure TLS connection was established';
const TLS_REFUSED = /^ERR_SSL_.{0,40}(?:WRONG_VERSION_NUMBER|UNSUPPORTED_PROTOCOL|ALERT_PROTOCOL_VERSION|ALERT_HANDSHAKE_FAILURE)$/;
/** 코드를 가진 오류 하나가 연결 · 협상 단계의 것인가. 이름 풀이의 시한은 code 가 접속 시한과 같은 'ETIMEDOUT' 이라 표지로 가른다(nameNotResolved). */
const connecting = (x) => x.syscall === 'connect' || x.syscall === 'getaddrinfo' || nameNotResolved(x) || String(x.message || '').slice(0, 300).includes(TLS_CUT)
  || (x.syscall !== 'read' && x.syscall !== 'write' && (NOT_SENT_NET_CODES.has(x.code) || TLS_REFUSED.test(x.code.slice(0, 80))));   // 같은 코드라도 읽고 쓰다가 난 것은 붙은 뒤의 일이다(길이 끊기면 read EHOSTUNREACH 가 난다)

const flag = (e, k) => { if (e && typeof e === 'object') { try { Object.defineProperty(e, k, { value: true, configurable: true }); } catch { /* 얼린 오류 */ } } return e; };
/** 연결을 만드는 도중에 난 오류 — 요청은 아직 싣지 않았다. */
export const markNotSent = (e) => flag(e, 'beforeRequest');
/** 이 요청의 앞 걸음(리다이렉트)이 이미 나갔다 — 뒤 걸음의 연결 실패를 ‘보내지 않음’ 으로 읽지 않게. */
export const markSent = (e) => flag(e, 'requestSent');
/**
 * fetch 한 번 — 요청을 **한 번이라도** 연결에 실은 뒤에 난 오류에는 ‘나감’ 표지를 단다. fetch 는 421 응답을 받으면 같은 요청을 새 연결로 스스로 다시 보내는데(표준 동작 · 끌 수 없다),
 *   그 새 연결이 서지 못하면 접속기의 ‘요청 전’ 표지만 남아 이미 나간 비밀번호를 ‘보내지 않음’ 으로 읽었다(재현 — 주기 재검증이 거부된 값을 되풀이해 보냈다). 실은 때는 undici 가 알려 준다(onConnect — 요청을 쓰기 직전).
 */
export async function fetchMarked(url, opts = {}) {
  const d = opts.dispatcher; if (typeof d?.dispatch !== 'function') return fetch(url, opts);
  let sent = false; const hook = (h) => { const w = Object.create(h); for (const k of ['onConnect', 'onRequestStart']) if (typeof h[k] === 'function') w[k] = (...a) => { sent = true; return h[k](...a); }; return w; };
  try { return await fetch(url, { ...opts, dispatcher: { dispatch: (o, h) => d.dispatch(o, hook(h)) } }); } catch (e) { throw sent ? markSent(e) : e; }
}

/** 감싼 오류(cause 사슬 · 주소 여럿을 시도한 errors)를 편다. */
function unfold(e) {
  const out = []; const walk = (x, d) => { if (!x || d > 4 || out.length >= 12 || out.includes(x)) return; out.push(x); if (typeof x !== 'object') return; walk(x.cause, d + 1); for (const y of Array.isArray(x.errors) ? x.errors.slice(0, 8) : []) walk(y, d + 1); };
  walk(e, 0); return out;
}
/** 코드가 하나라도 다른 것이면 ‘분명하지 않음’. 코드가 없으면 문구에서 연결 실패 코드를 찾는다. */
export function neverSent(e) {
  const all = unfold(e);
  if (all.some((x) => x.requestSent === true)) return false;
  if (all.some((x) => x.beforeRequest === true)) return true;
  const coded = all.filter((x) => typeof x.code === 'string' && x.code && !(Array.isArray(x.errors) && x.errors.length));   // 여럿을 묶은 오류의 code 는 첫 오류의 사본이다 — 낱개로 본다
  if (coded.length) return coded.every(connecting);
  const m = String(e?.message || e || '').slice(0, 600);
  return !/ECONNRESET|EPIPE/.test(m) && /\b(?:ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|EHOSTDOWN|ENETUNREACH|ENETDOWN|EAI_AGAIN)\b/.test(m);
}

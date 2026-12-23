/**
 * writeOutcome.js — **상태를 버리지 않는 쓰기**(api.sendJsonStatus)의 결과 판정 한 벌(v3.80).
 *   스냅샷 보류(views/tools/snapshots/snapText.js — v3.77 재반증 r3770i ~ r3770k 가 다듬은 규칙)에서 떼어 냈다. VM 성격 수동 지정이 같은 판정을 쓴다
 *   (루트 CLAUDE.md '판정 코어는 하나' — 규칙을 고치면 이 파일 하나만 고친다). 라우트마다 다른 것은 '판이 바뀜' · '파일을 못 읽음' 의 코드 글자뿐이다.
 *
 * 결과(HTTP 상태가 먼저, 본문은 그 안에서만):
 *   'ok'       2xx + { ok:true }
 *   'changed'  409 + 판 코드(codes.changed — 판이 바뀜: 아무것도 바꾸지 않았다 · 우리가 본 판이 옛것)
 *   'gone'     404(대상이 없음 — 아무것도 바꾸지 않았다 · 우리가 본 목록이 옛것)
 *   'refused'  그 밖의 4xx(서버 · 앞단이 받지 않았다 — 400 · 403 · 413 · 429 · OTP 등록 403 · 다른 409 …) · 2xx + { ok:false } ·
 *              503 + 못 읽음 코드(codes.unreadable — 파일을 못 읽어 쓰기 전에 거절)
 *   'unknown'  그 밖 — 5xx(처리 도중 예외는 쓰기 뒤일 수 있다) · 앞단 502 · 504 · JSON 이 아닌 2xx · 답 없음 · 상태 없음 · 앞단이 넘긴(3xx) 응답
 *   r3770i 는 본문 모양(ok:false + 사유 글자)으로 ‘안 바뀜’ 을 골라 다른 거절(429 { error } · 413 · OTP 403)을 ‘모름’ 으로 읽었고(J1),
 *   api.js 는 JSON 이 아닌 400 · 409 를 {} 로 돌려줘 ‘성공’ 으로 읽혔다(J4) — 그래서 상태로 가른다.
 */

/**
 * @param {number} status
 * @param {any} data
 * @param {boolean} [redirected]
 * @param {{ changed?: string, unreadable?: string|string[] }} [codes]
 * @returns {'ok'|'changed'|'gone'|'refused'|'unknown'}
 */
export function writeOutcome(status, data, redirected = false, codes = {}) {
  if (redirected) return 'unknown';   // r3770k K1: 앞단이 넘긴(3xx) 응답은 이 쓰기의 답이 아니다 — 303 이면 같은 주소의 GET 목록 { ok:true } 이 성공으로 읽혔다
  const st = Number(status) || 0;
  const b = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  if (st >= 200 && st < 300) return b?.ok === true ? 'ok' : b?.ok === false ? 'refused' : 'unknown';
  if (st === 409) return codes.changed && b?.code === codes.changed ? 'changed' : 'refused';
  if (st === 404) return 'gone';
  if (st >= 400 && st < 500) return 'refused';
  // codes.unreadable — 쓰기 전에 거절한 503 코드(글자 하나 또는 여럿 — 예: 파일 못 읽음 · 파일 쓰기 실패 — VM 성격 지정 디버깅 2회차)
  if (st === 503 && codes.unreadable && typeof b?.code === 'string' && [].concat(codes.unreadable).includes(b.code)) return 'refused';
  return 'unknown';
}

const HTTP_TEXT = Object.freeze({ 403: '권한이 없습니다', 404: '대상을 찾을 수 없습니다', 413: '요청 본문이 너무 큽니다', 429: '요청이 너무 많습니다 — 잠시 뒤 다시 시도해 주세요' });
const hangul = (v) => (typeof v === 'string' && /[가-힣]/.test(v) ? v.trim().slice(0, 300) : '');
/** 실패 사유 글 — 사람이 읽을 서버 사유(한글)가 먼저, 없으면 상태로(영문 코드는 괄호에 — ‘forbidden’ 만 보이지 않게). */
export function writeFailMessage(st, b, o) {
  const said = hangul(b?.reason) || hangul(b?.error);
  if (said) return said;
  const code = [b?.code, b?.error, b?.reason].find((v) => typeof v === 'string' && v.trim());
  const base = HTTP_TEXT[st] || (o !== 'unknown' ? '요청이 거절되었습니다' : st >= 200 && st < 300 ? '응답 본문을 읽지 못했습니다' : '서버 · 앞단 오류');
  return `${base}(HTTP ${st}${code ? ` · ${String(code).trim().slice(0, 60)}` : ''})`;
}

/**
 * 쓰기 하나 — call() 은 api.sendJsonStatus 의 약속({ status, data, redirected }). 성공('ok')이면 본문, 아니면 [prop](결과) · status · body 를 단 오류를 던진다.
 *   답을 받지 못했으면(연결 · 시한 — call 이 던짐) 'unknown', 401(세션 끝 — 인증에서 거절)은 'refused'.
 *   okShape(본문) — 그 라우트의 성공 모양(r3770k K1): 2xx + ok:true 라도 모양이 다르면(다른 라우트의 응답) 결과를 모른다.
 * @param {() => any} call
 * @param {(data:any) => boolean} [okShape]
 * @param {{ changed?: string, unreadable?: string }} [codes]
 * @param {string} [prop]  오류에 다는 결과 속성 이름(보류 화면은 'holdOutcome' — 기존 호출부 그대로)
 */
export function statusWrite(call, okShape = () => true, codes = {}, prop = 'outcome') {
  return Promise.resolve().then(call).then((r) => {
    const st = Number(r?.status) || 0;
    let o = writeOutcome(st, r?.data, !!r?.redirected, codes);
    const odd = o === 'ok' && !okShape(r.data);
    if (odd) o = 'unknown';
    if (o === 'ok') return r.data;
    const b = r?.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {};
    const m = r?.redirected ? `요청이 다른 주소로 넘겨졌습니다(HTTP ${st})` : odd ? `예상하지 못한 응답입니다(HTTP ${st})` : writeFailMessage(st, b, o);
    throw Object.assign(new Error(m), { [prop]: o, status: st, body: b });
  }, (e) => {
    if (e?.[prop]) throw e;
    const st = Number(e?.status) || 0;
    const raw = String(e?.message || '').trim().slice(0, 120);
    throw Object.assign(new Error(st === 401 ? (raw || '세션이 만료되었습니다.') : `응답을 받지 못했습니다${raw ? `(${raw})` : ''}`), { [prop]: st === 401 ? 'refused' : 'unknown', status: st, body: {} });
  });
}

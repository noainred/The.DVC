/**
 * pwrotate/chIdrac.js — iDRAC 통로(Redfish). 계정 목록을 읽어 로그인을 확인하고, 계정 자원에 PATCH {Password} 로 바꾼다.
 *
 * ⚠ 정직한 한계: **실기에서 돌려 보지 못했다**(이 저장소에 iDRAC 비밀번호 변경 선례가 없다 — v3.92 신규). 가짜 응답 단위 테스트만 있다.
 *   그래서 처음 쓰는 법인에서는 반드시 시험 단계(몇 대)로 확인한다.
 *  · 요청은 `idrac/redfish.js bmcFetch`(리다이렉트는 같은 상대만 · 자체서명 허용 디스패처)를 그대로 쓴다.
 *  · 401 만 인증 거부다. 403 · 5xx · 시한은 판정 못 함(멈춘다 — 다음 후보를 넣지 않는다).
 *  · 값은 요청 본문(TLS)으로만 보낸다 — 주소 · 로그에 싣지 않는다.
 *  · **차단(잠금) 중의 401 은 '값이 틀림' 이 아니다**(v3.94): 장비가 차단 중이면 맞는 값도 401 이다 — 그것을 거부로 적으면 맞는 후보가 '한 번 거부된 값' 으로 남아
 *    그 서버에 다시 들어가지 못한다. 가를 수 있는 단서는 둘뿐이다(둘 다 **실기 미확인 — 추정**):
 *    ① 응답이 차단을 말한다(429 · Retry-After · 본문 메시지의 잠금 문구) ② 이 통로가 같은 장비에서 이미 `BLOCK_AFTER` 번 연속 401 을 받았다(그 뒤의 401 은 판정 불가).
 *    둘 중 하나면 'lockout'(멈춤 — 거부로 적지 않는다 · 검증이면 '검증 대기'). 다른 곳에서 걸어 둔 차단을 문구 없이 401 로만 답하는 장비는 가르지 못한다(남은 한계).
 *  · **계정 목록의 길은 둘이다**(v3.141 — 수집기 `redfish.js` 의 계정 조회와 같은 순서): `AccountService/Accounts`, 거기 없으면 `Managers/<id>/Accounts`(옛 펌웨어).
 *    경로는 그 장비가 돌려준 목록에서 고르되 **아는 꼴만** 받는다 — 응답의 링크를 그대로 따라가 다른 자원을 읽거나 PATCH 하지 않는다.
 *  · **못 읽은 칸은 '없음' 이 아니다**(v3.141): 바꿀 계정을 찾았으면 나머지 칸의 오류(503 등)는 결과를 바꾸지 않고, 못 찾았는데 못 읽은 칸이 있으면 '모름' 이다.
 *  · **새 값은 몇 초 뒤에 통할 수 있다**(v3.141): 변경을 보낸 뒤 확인 로그인 전에 `SETTLE_MS` 를 **한 번** 기다린다. 거부가 나왔다고 다시 넣지 않는다 — 같은 값을 거듭 넣으면 장비가 센다.
 */
import { bmcFetch } from '../idrac/redfish.js';
import { isTlsPeerError } from '../security/tlsTrust.js';
import { abortableSleep } from '../util/resilientFetch.js';
import { neverSent } from '../util/notSent.js';

const T_MS = 20_000;
/** 변경을 보낸 뒤 새 값으로 확인하기까지 — Dell 이 공개한 비밀번호 변경 스크립트(Invoke-ChangeIdracUserPasswordREDFISH)가 PATCH 성공 뒤 3초를 쉰다. 실기 미확인. */
const SETTLE_MS = 3_000;
const MAX_ACCOUNTS = 32;
const DEV_ACCOUNT_RE = /^[A-Za-z0-9._@-]{1,32}$/;
const LIST_SERVICE = '/redfish/v1/AccountService/Accounts';
const LIST_MANAGERS = '/redfish/v1/Managers';
const SEG = '[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}';   // 점으로 시작하는 조각('..')은 받지 않는다
const MANAGER_RE = new RegExp(`^${LIST_MANAGERS}/${SEG}/?$`);
const ACCOUNT_RE = new RegExp(`^/redfish/v1/(?:AccountService|Managers/${SEG})/Accounts/${SEG}/?$`);
/** 같은 장비에서 연속 401 이 이만큼 쌓인 뒤의 401 은 '값이 틀림' 으로 세지 않는다(iDRAC 기본 차단 문턱이 3회로 알려져 있다 — 기억 기준 · 실기 미확인). */
export const BLOCK_AFTER = 3;
const BLOCK_WINDOW_MS = 10 * 60_000;
/** 응답이 차단(잠금)을 말하는가 — 상태 · 헤더 · 본문 메시지(길이를 먼저 자른다). */
export function lockSign(r) {
  if (!r) return false;
  if (r.status === 429) return true;
  if ((r.status === 401 || r.status === 403 || r.status === 503) && r.retryAfter) return true;
  if (r.status !== 401 && r.status !== 403) return false;
  let text = '';
  try { text = JSON.stringify(r.json?.error ?? r.json ?? '').slice(0, 2000); } catch { text = ''; }
  return /locked|lockout|blocked|penalty|too many/i.test(text);
}

const baseOf = (t) => { let b = String(t.host || '').trim().slice(0, 2048); if (!/^https?:\/\//i.test(b)) b = `https://${b}`; return b.replace(/\/$/, ''); };
/** 평문(http://)으로 등록된 대상인가 — 이 통로는 후보 값(Basic) · 새 값(PATCH 본문)을 TLS 로만 보낸다(v3.116 점검 C2: 예전에는 등록값의 스킴을 그대로 썼다). */
export const isPlainHttp = (t) => !/^https:\/\//i.test(baseOf(t));
const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`, 'utf8').toString('base64')}`;
const sig = (signal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(T_MS)]) : AbortSignal.timeout(T_MS));

function loginOf(e) {
  if (isTlsPeerError(e)) return 'hostkey';                             // 장비 인증서를 승인하지 않았다 — 비밀번호를 보내기 전에 끊은 것(할 일이 '접속 실패' 와 다르다)
  const m = String(e?.message || e || '').slice(0, 300);
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timed? ?out|aborted/i.test(m)) return 'timeout';
  return 'unreachable';
}

/** 응답의 메시지들(MessageId · 문구 — 길이를 먼저 자른다). */
function messagesOf(json) {
  const out = [{ MessageId: json?.error?.code, Message: json?.error?.message }];
  for (const l of [json?.error?.['@Message.ExtendedInfo'], json?.['@Message.ExtendedInfo'], json?.['Password@Message.ExtendedInfo']]) if (Array.isArray(l)) for (const m of l.slice(0, 8)) out.push(m);
  return out.map((m) => ({ id: String(m?.MessageId || '').slice(0, 200), text: String(m?.Message || '').slice(0, 500) }));
}
/**
 * 400 이 '새 값을 받을 수 없음(정책)' 을 말하는가(v3.141 — 예전에는 400 이면 전부 정책 거절이었다: 다른 작업 진행 중 · 요청 형식 오류도).
 * 우리가 보내는 칸은 Password 하나라 **값에 대한** Redfish 공통 메시지(Base 등록부)는 곧 이 값의 거절이다. 등록부 밖의 문구는 비밀번호와 정책을 함께 말할 때만.
 */
const POLICY_ID = /\.(?:PasswordIncorrectLength|PasswordReuseTooRecent|PasswordComplexityNotMet|StringValueToo(?:Long|Short)|PropertyValue(?:FormatError|Error|Incorrect|OutOfRange|NotInList))$/;
const POLICY_TEXT = /too (?:long|short|weak|recent)|length|complex|strength|policy|previously used/i;
const policySaid = (json) => messagesOf(json).some((m) => POLICY_ID.test(m.id) || (/password/i.test(m.text) && POLICY_TEXT.test(m.text)));
const notStarted = () => Object.assign(new Error('대상 시한 — 보내지 않음'), { name: 'AbortError', notStarted: true });

export function createIdracChannel({ _fetch = bmcFetch, settleMs = SETTLE_MS } = {}) {
  const call = async (t, auth, method, path, body, signal, extra = {}) => {
    if (isPlainHttp(t)) throw Object.assign(new Error('평문 주소로는 보내지 않습니다'), { code: 'PW_PLAIN_HTTP' });   // 이중 방어 — open 이 먼저 막는다
    const url = `${baseOf(t)}${path}`;
    const res = await _fetch(url, {
      method, signal: sig(signal),
      headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    // 같은 상대의 리다이렉트를 따라갔으면 답한 자리(앞에 붙은 등록 경로는 뺀다) — bmcFetch 는 301 · 302 · 303 을 조회(GET)로 바꿔 따라간다
    let at = path;
    if (res.url) { const from = new URL(url).pathname; const to = new URL(res.url).pathname; if (to !== from) at = to.slice(from.length - path.length); }
    return { status: res.status, json, at, etag: res.headers?.get?.('etag') || '', retryAfter: String(res.headers?.get?.('retry-after') || '').slice(0, 40) };
  };
  // 장비(주소)마다 연속 401 횟수 — 이 통로 묶음(= 실행 묶음 하나) 안에서만 센다. 200 을 받으면 지운다.
  const denied = new Map();
  const deniedN = (t) => { const d = denied.get(baseOf(t)); return d && Date.now() - d.at < BLOCK_WINDOW_MS ? d.n : 0; };
  /** 401 한 건을 판정한다 — 'reject'(값이 틀림) | 'lockout'(차단 중이거나 가를 수 없음). */
  const on401 = (t, r) => {
    const n = deniedN(t);
    denied.set(baseOf(t), { n: n + 1, at: Date.now() });
    return lockSign(r) || n >= BLOCK_AFTER ? 'lockout' : 'reject';
  };

  /**
   * @param {()=>void} [o.onLoginReject] 연 뒤의 요청이 401 일 때마다 부른다(요청마다 인증한다 — 열 때의 거부는 돌려주는 login 이다) — 엔진이 시도 기록에 싣는다.
   * @param {()=>void} [o.onSecret] 비밀번호를 실은 첫 요청을 보내기 직전에 부른다(연결조차 되지 않았으면 돌려주는 sent 가 false 다)
   */
  const open = async (t, account, password, { signal, onLoginReject = null, onSecret = null } = {}) => {
    // sent — 이 계정의 값을 실은 요청이 나갔는가(v3.141 — 시도 예산이 읽는다). **보내기 전에 끝난 것이 분명할 때만 false** 다: 요청 도중의 끊김처럼 모르는 것은 나갔다고 본다
    //   (낱말은 '접속 실패' 라, 표지가 없으면 세지 않는다 — 값을 받고 답 없이 끊는 장비에 같은 후보를 점검마다 다시 넣었다 — 재현).
    if (!DEV_ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error', sent: false };
    if (isPlainHttp(t)) return { login: 'error', sent: false };   // 아무것도 보내지 않는다(대상 목록이 먼저 '통로 없음' 으로 거른다 — targets.js idrac-plain-http)
    const cred = { auth: basic(account, password) };
    const get = (path) => call(t, cred.auth, 'GET', path, null, signal);
    let answered = false; let read = false; let accepted = false;
    let cells = []; let blind = 0;   // 계정 칸의 경로 · 읽지 못한 것의 수(0 이 아니면 '계정 없음' 이라고 하지 않는다)
    /** 목록 응답 하나 → 멈출 사유(login) 또는 ''. 404 는 '그 길이 없음' 이고, 그 밖의 못 읽음 · 모르는 꼴의 링크 · 다음 쪽은 읽지 못한 것으로 센다. */
    const take = (r, isList = true) => {
      answered = true;
      if (r.status === 401) return read ? 'lockout' : on401(t, r);     // 앞 목록을 읽은 뒤의 401 은 '값이 틀림' 이 아니다
      if (lockSign(r)) return 'lockout';
      if (r.status === 403) { accepted = true; return 'error'; }        // 자격 증명은 알아봤고 권한이 없다(Redfish DSP0266 의 403) — 값은 맞다. '가리지 못함' 으로 적으면 다음 점검이 틀린 후보를 먼저 넣는다
      if (!isList) return '';
      const all = r.status === 200 && Array.isArray(r.json?.Members) ? r.json.Members : null;
      if (!all) { if (r.status !== 404) blind += 1; return ''; }
      read = true;
      cells = all.map((m) => String(m?.['@odata.id'] || '')).filter((p) => ACCOUNT_RE.test(p)).slice(0, MAX_ACCOUNTS);
      blind += all.length - cells.length + (r.json['Members@odata.nextLink'] ? 1 : 0);
      return '';
    };
    try {
      onSecret?.();
      let stop = take(await get(LIST_SERVICE));
      if (!stop && !cells.length) {
        const m = await get(LIST_MANAGERS);
        stop = take(m, false);
        const known = Array.isArray(m.json?.Members) ? m.json.Members.map((x) => String(x?.['@odata.id'] || '')).find((p) => MANAGER_RE.test(p)) : '';
        if (!stop) stop = take(await get(`${(known || `${LIST_MANAGERS}/iDRAC.Embedded.1`).replace(/\/$/, '')}/Accounts`));
      }
      if (stop || !read) return { login: stop || 'error', sent: true, ...(accepted ? { accepted } : {}) };
    } catch (e) { return { login: loginOf(e), sent: answered || !neverSent(e) }; }
    denied.delete(baseOf(t));

    const book = new Map();   // 이름 → { path, etag, used } — 찾은 만큼만(바꿀 계정을 찾으면 나머지 칸은 읽지 않는다)
    let next = 0; let missed = blind; let halted = false; let tell = onLoginReject;
    /** 연 뒤의 401 — 장비가 센 거부다(연속 횟수 · 시도 기록). */
    const refused = (r) => { tell?.(); return on401(t, r); };
    /** 칸을 차례로 읽어 names 를 찾는다. 인증 거부 · 차단 표지 · 끊김을 만나면 거기서 멈춘다 — 남은 칸마다 같은 실패를 쌓지 않는다. */
    const find = async (names) => {
      while (!halted && next < cells.length && names.some((a) => !book.has(a))) {
        const p = cells[next]; next += 1;
        const r = await get(p).catch(() => null);
        if (r?.status === 401) refused(r);
        if (!r || r.status === 401 || lockSign(r)) { halted = true; missed += 1; }
        else if (r.status !== 200 || typeof r.json?.UserName !== 'string') missed += 1;   // 이름 칸이 없는 200(깨진 본문)도 못 읽은 것이다 — 빈 칸은 UserName 이 '' 다
        else if (r.json.UserName) book.set(r.json.UserName, { path: ACCOUNT_RE.test(r.at) ? r.at : p, etag: r.etag, used: false });
      }
    };
    const whole = () => next >= cells.length && missed === 0;            // 전부 읽었다 — 이때만 '없음' 이다

    const session = {
      persistent: true, family: 'device',
      async probe(accounts) {
        await find(accounts);
        if (!book.has(account) && !whole()) return null;                 // 바꿀 계정의 칸을 못 읽었을 수 있다 — '없음' 도 '통과' 도 아니다
        const out = {};
        for (const a of accounts) out[a] = book.has(a) ? 'local' : whole() ? 'missing' : 'unknown';
        return { accounts: out, deviceAccounts: whole() ? book.size : null };
      },
      async change({ account: a, newValue }) {
        await find([a]);
        const hit = book.get(a);
        if (!hit && !signal?.aborted) return { ok: false, code: whole() ? 'account-missing' : 'unknown-local' };
        if (hit?.used) {
          // 되돌리기 — 앞의 PATCH 로 ETag 가 낡았다(If-Match 를 엄격히 보는 장비는 412 로 거절한다). 읽기가 401 이면 옛 값이 이미 막힌 것(= 새 값이 들어갔다)이라 PATCH 로 거부를 하나 더 만들지 않는다.
          const now = await get(hit.path).catch(() => null);
          if (!now || lockSign(now)) return { ok: false, code: now ? 'lockout' : 'network' };
          if (now.status === 401) { refused(now); return { ok: false, code: 'auth-reject' }; }
          hit.etag = now.status === 200 ? now.etag : '';
        }
        if (signal?.aborted) throw notStarted();                         // 시한이 지났다(칸을 찾는 동안에도) — 보내지 않는다(분명히 미변경)
        hit.used = true;
        let r = null;
        try { r = await call(t, cred.auth, 'PATCH', hit.path, { Password: newValue }, signal, hit.etag ? { 'If-Match': hit.etag } : {}); }
        catch (e) { if (neverSent(e)) return { ok: false, code: isTlsPeerError(e) ? 'hostkey' : 'network' }; }   // 연결조차 못 했다 — 새 값이 나가지 않았다
        if (r?.status === 401) return { ok: false, code: refused(r) === 'lockout' ? 'lockout' : 'auth-reject' };
        if (r && r.status < 500 && lockSign(r)) return { ok: false, code: 'lockout' };
        if (r?.status === 403) return { ok: false, code: messagesOf(r.json).some((m) => /privilege/i.test(`${m.id} ${m.text}`)) ? 'not-admin' : 'change-error' };   // 값은 받아들여졌다 — '인증 거부' 가 아니다
        if (r?.status === 400) return { ok: false, code: policySaid(r.json) ? 'policy-reject' : 'change-error' };
        if (r && r.status >= 300 && r.status < 500) return { ok: false, code: 'change-error' };
        // 받아들였거나(200 · 204) 바뀌었는지 모른다(답을 못 받음 · 5xx · 202 접수 · 다른 자리로 옮겨 간 답) — 어느 쪽이든 부르는 쪽이 새 값으로 확인한다. 그 전에 한 번 기다린다.
        await abortableSleep(settleMs, signal).catch(() => {});
        return (r?.status === 200 || r?.status === 204) && r.at === hit.path ? { ok: true } : { ok: false, unknown: true };
      },
      rekey(newValue) { cred.auth = basic(account, newValue); tell = null; },   // 바꾼 칸은 다시 쓸 때 새로 읽는다(used)
      async close() { /* 세션을 만들지 않는다(요청마다 인증) */ },
    };
    return { login: 'ok', session, sent: true };
  };

  return {
    kind: 'idrac', errorKinds: {}, tellsSecret: true, open,
    async validate(t, account, password, o) { const r = await open(t, account, password, o); return { login: r.login, sent: r.sent, ...(r.accepted ? { accepted: true } : {}) }; },
  };
}

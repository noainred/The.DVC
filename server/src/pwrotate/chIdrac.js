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
 *    둘 중 하나면 'lockout'(멈춤 — 시도 기록에 넣지 않는다 · 검증이면 '검증 대기'). 다른 곳에서 걸어 둔 차단을 문구 없이 401 로만 답하는 장비는 가르지 못한다(남은 한계).
 */
import { bmcFetch } from '../idrac/redfish.js';
import { neverSent } from '../util/notSent.js';

const T_MS = 20_000;
const MAX_ACCOUNTS = 32;
const DEV_ACCOUNT_RE = /^[A-Za-z0-9._@-]{1,32}$/;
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
  const m = String(e?.message || e || '').slice(0, 300);
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timed? ?out|aborted/i.test(m)) return 'timeout';
  return 'unreachable';
}

export function createIdracChannel({ _fetch = bmcFetch } = {}) {
  const call = async (t, auth, method, path, body, signal, extra = {}) => {
    if (isPlainHttp(t)) throw Object.assign(new Error('평문 주소로는 보내지 않습니다'), { code: 'PW_PLAIN_HTTP' });   // 이중 방어 — open 이 먼저 막는다
    const res = await _fetch(`${baseOf(t)}${path}`, {
      method, signal: sig(signal),
      headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { status: res.status, json, etag: res.headers?.get?.('etag') || '', retryAfter: String(res.headers?.get?.('retry-after') || '').slice(0, 40) };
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

  const open = async (t, account, password, { signal, onSecret } = {}) => {
    if (!DEV_ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error' };
    if (isPlainHttp(t)) return { login: 'error' };   // 아무것도 보내지 않는다(대상 목록이 먼저 '통로 없음' 으로 거른다 — targets.js idrac-plain-http)
    const cred = { auth: basic(account, password) };
    let list;
    // 요청마다 비밀번호를 싣는다 — 연결이 되지 않은 것이 분명한 오류가 아니면 보낸 것이다(거부하면서 끊는 장비가 있다)
    try { list = await call(t, cred.auth, 'GET', '/redfish/v1/AccountService/Accounts', null, signal); onSecret?.(); }
    catch (e) { if (!neverSent(e)) onSecret?.(); return { login: loginOf(e) }; }
    if (list.status === 401) return { login: on401(t, list) };
    if (lockSign(list)) return { login: 'lockout' };
    if (list.status !== 200 || !Array.isArray(list.json?.Members)) return { login: 'error' };
    denied.delete(baseOf(t));
    const paths = list.json.Members.map((m) => String(m?.['@odata.id'] || '')).filter((p) => /^\/redfish\/v1\/[A-Za-z0-9/._-]{1,160}$/.test(p)).slice(0, MAX_ACCOUNTS);
    let found = null;   // 이름 → {path, etag}

    const loadAccounts = async () => {
      if (found) return found;
      const m = new Map();
      for (const p of paths) {
        const r = await call(t, cred.auth, 'GET', p, null, signal).catch(() => null);
        if (!r || r.status !== 200) return null;                       // 하나라도 못 읽으면 '없음' 이라고 하지 않는다
        const name = String(r.json?.UserName || '');
        if (name) m.set(name, { path: p, etag: r.etag, enabled: r.json?.Enabled !== false });
      }
      found = m; return m;
    };

    const session = {
      persistent: true, family: 'device',
      async probe(accounts) {
        const m = await loadAccounts();
        if (!m) return null;
        const out = {};
        for (const a of accounts) out[a] = m.has(a) ? 'local' : 'missing';
        return { accounts: out, deviceAccounts: m.size };
      },
      async change({ account: a, newValue }) {
        const m = await loadAccounts();
        const hit = m?.get(a);
        if (!hit) return { ok: false, code: 'change-error' };
        let r;
        try { r = await call(t, cred.auth, 'PATCH', hit.path, { Password: newValue }, signal, hit.etag ? { 'If-Match': hit.etag } : {}); }
        catch { return { ok: false, unknown: true }; }                  // 보냈는데 응답을 못 받음 — 바뀌었는지 모른다
        if (r.status === 200 || r.status === 204) return { ok: true };
        if (r.status === 400) return { ok: false, code: 'policy-reject' };
        if (r.status === 401 || r.status === 403) return { ok: false, code: 'auth-reject' };
        if (r.status === 412) return { ok: false, code: 'change-error' };
        return r.status >= 500 ? { ok: false, unknown: true } : { ok: false, code: 'change-error' };
      },
      rekey(newValue) { cred.auth = basic(account, newValue); found = null; },
      async close() { /* 세션을 만들지 않는다(요청마다 인증) */ },
    };
    return { login: 'ok', session };
  };

  return {
    kind: 'idrac', errorKinds: {}, tellsSecret: true, open,
    async validate(t, account, password, o) { const r = await open(t, account, password, o); return r.login; },
  };
}

/**
 * pwrotate/chIdrac.js — iDRAC 통로(Redfish). 계정 목록을 읽어 로그인을 확인하고, 계정 자원에 PATCH {Password} 로 바꾼다.
 *
 * ⚠ 정직한 한계: **실기에서 돌려 보지 못했다**(이 저장소에 iDRAC 비밀번호 변경 선례가 없다 — v2.915 신규). 가짜 응답 단위 테스트만 있다.
 *   그래서 처음 쓰는 법인에서는 반드시 시험 단계(몇 대)로 확인한다.
 *  · 요청은 `idrac/redfish.js bmcFetch`(리다이렉트는 같은 상대만 · 자체서명 허용 디스패처)를 그대로 쓴다.
 *  · 401 만 인증 거부다. 403 · 5xx · 시한은 판정 못 함(멈춘다 — 다음 후보를 넣지 않는다).
 *  · 값은 요청 본문(TLS)으로만 보낸다 — 주소 · 로그에 싣지 않는다.
 */
import { bmcFetch } from '../idrac/redfish.js';

const T_MS = 20_000;
const MAX_ACCOUNTS = 32;
const DEV_ACCOUNT_RE = /^[A-Za-z0-9._@-]{1,32}$/;

const baseOf = (t) => { let b = String(t.host || '').trim(); if (!/^https?:\/\//.test(b)) b = `https://${b}`; return b.replace(/\/$/, ''); };
const basic = (u, p) => `Basic ${Buffer.from(`${u}:${p}`, 'utf8').toString('base64')}`;
const sig = (signal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(T_MS)]) : AbortSignal.timeout(T_MS));

function loginOf(e) {
  const m = String(e?.message || e || '').slice(0, 300);
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timed? ?out|aborted/i.test(m)) return 'timeout';
  return 'unreachable';
}

export function createIdracChannel({ _fetch = bmcFetch } = {}) {
  const call = async (t, auth, method, path, body, signal, extra = {}) => {
    const res = await _fetch(`${baseOf(t)}${path}`, {
      method, signal: sig(signal),
      headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { status: res.status, json, etag: res.headers?.get?.('etag') || '' };
  };

  const open = async (t, account, password, { signal } = {}) => {
    if (!DEV_ACCOUNT_RE.test(String(account)) || !t.host) return { login: 'error' };
    const cred = { auth: basic(account, password) };
    let list;
    try { list = await call(t, cred.auth, 'GET', '/redfish/v1/AccountService/Accounts', null, signal); }
    catch (e) { return { login: loginOf(e) }; }
    if (list.status === 401) return { login: 'reject' };
    if (list.status !== 200 || !Array.isArray(list.json?.Members)) return { login: 'error' };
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
    kind: 'idrac', errorKinds: {}, open,
    async validate(t, account, password, o) { const r = await open(t, account, password, o); return r.login; },
  };
}

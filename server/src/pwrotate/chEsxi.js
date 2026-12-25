/**
 * pwrotate/chEsxi.js — ESXi 로컬 계정 통로. **vCenter 를 거쳐** 호스트의 계정 관리자(HostLocalAccountManager.UpdateUser)로 바꾼다.
 *
 * ⚠ 정직한 한계: **실기에서 돌려 보지 못했다**(선례 없음 — v3.92 신규 · 가짜 클라이언트 단위 테스트만).
 *  · 이전 값을 넣지 않는다(vCenter 권한으로 재설정) — 그래서 '기존 값 찾기' 가 없고, 되돌리기도 없다(이전 값 모름).
 *  · 검증은 호스트에 **직접** 새 값으로 로그인해 본다. 잠금 모드(lockdown)나 방화벽으로 직접 로그인이 막힌 호스트는 '검증 대기' 로 남는다
 *    (인증 거부가 분명할 때만 '확인 필요').
 *  · 계정 이름은 ESXi 로컬 사용자만(`root` 등). 값은 SOAP 본문(TLS)으로만 간다.
 *  · 시한(v3.94): `clientFor(vcenterId, signal)` 이 그 대상의 시한에 묶인 클라이언트를 준다 — 시한이 지나면 진행 중인 호출(계정 변경 포함)이 실제로 끊긴다.
 *    변경 요청을 보내기 **전에** 시한이 지났으면 보내지 않고 미변경(`notStarted`), 보낸 뒤 끊겼으면 '결과 모름' 이다(바뀌었을 수 있다).
 */
import { neverSent } from '../util/notSent.js';

const ESX_ACCOUNT_RE = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;
const HOST_REF_RE = /^host-[0-9]{1,12}$/;
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function loginOf(e) {
  const m = String(e?.message || e || '').slice(0, 400);
  if (e?.authFailed || /InvalidLogin/.test(m)) return 'reject';
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timed? ?out|aborted|시한/i.test(m)) return 'timeout';
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|ECONNRESET|fetch failed/i.test(m)) return 'unreachable';
  return 'error';
}

/**
 * @param {object} o
 * @param {(vcenterId:string, signal?:AbortSignal)=>Promise<{c:object}>} o.clientFor 로그인된 vCenter SOAP 클라이언트(signal — 그 대상의 시한)
 * @param {(t:object, account:string, password:string, signal?:AbortSignal, onAsk?:()=>void)=>Promise<void>} o.directLogin 호스트 직접 로그인(성공하면 곧바로 로그아웃). 거부는 던진다. onAsk 는 비밀번호를 싣기 직전에 부른다.
 */
export function createEsxiChannel({ clientFor, directLogin }) {
  const open = async (t, account, _password, { signal } = {}) => {
    if (!ESX_ACCOUNT_RE.test(String(account)) || !HOST_REF_RE.test(String(t.moref || ''))) return { login: 'error' };
    if (signal?.aborted) return { login: 'timeout' };
    let c; let mgr;
    try {
      ({ c } = await clientFor(t.vcenterId, signal));
      const objs = await c.retrieveObjectProps('HostSystem', t.moref, ['configManager.accountManager', 'runtime.connectionState']);
      const p = objs?.[0]?.props || {};
      mgr = /^[A-Za-z0-9-]{1,64}$/.exec(String(p['configManager.accountManager'] || '').replace(/<[^>]*>/g, '').trim())?.[0] || '';
      if (String(p['runtime.connectionState'] || '').replace(/<[^>]*>/g, '').trim() !== 'connected') return { login: 'unreachable' };
    } catch (e) { const l = signal?.aborted ? 'timeout' : loginOf(e); return { login: l === 'reject' ? 'error' : l }; }   // vCenter 쪽 인증 문제는 이 계정의 거부가 아니다
    if (!mgr) return { login: 'error' };
    const session = {
      persistent: true, family: 'device', viaManager: true,
      async probe(accounts) { const out = {}; for (const a of accounts) out[a] = 'local'; return { accounts: out }; },   // 사용자 목록을 따로 읽지 않는다 — 없는 계정이면 UpdateUser 가 거절한다
      async change({ account: a, newValue }) {
        if (!ESX_ACCOUNT_RE.test(String(a))) return { ok: false, code: 'change-error' };
        // 시한이 지났으면 보내지 않는다(분명히 미변경) — 보낸 뒤 끊긴 것만 '결과 모름' 이다
        if (signal?.aborted) throw Object.assign(new Error('대상 시한 — 보내지 않음'), { name: 'AbortError', notStarted: true });
        try {
          await c.callRaw(`<UpdateUser xmlns="urn:vim25"><_this type="HostLocalAccountManager">${mgr}</_this>` +
            `<user><id>${xmlEsc(a)}</id><password>${xmlEsc(newValue)}</password></user></UpdateUser>`);
          return { ok: true };
        } catch (e) {
          // 시한에 끊긴 호출은 어디까지 갔는지 모른다 — 오류 문구로 '거절' 을 넘겨짚지 않는다(끊김 문구에 password · NoPermission 같은 낱말이 섞여도)
          if (signal?.aborted || e?.name === 'AbortError' || e?.name === 'TimeoutError') return { ok: false, unknown: true };
          const m = String(e?.message || '').slice(0, 400);
          if (/UserNotFound/.test(m)) return { ok: false, code: 'change-error' };
          if (/InvalidArgument|password|quality|complex/i.test(m) && !/timed? ?out/i.test(m)) return { ok: false, code: 'policy-reject' };
          if (/NoPermission|NotAuthenticated/.test(m)) return { ok: false, code: 'auth-reject' };
          return { ok: false, unknown: true };
        }
      },
      rekey() {}, async close() {},
    };
    return { login: 'ok', session };
  };
  return {
    kind: 'esxi', errorKinds: {}, tellsSecret: true, open, openIsAuth: false,   // 열기는 vCenter 에 호스트 연결만 묻는다 — 그 계정의 인증이 아니다(engine.verifyTarget 이 읽는다)
    async validate(t, account, password, { signal, onSecret } = {}) {
      if (typeof directLogin !== 'function' || !t.host) return 'unknown';
      if (signal?.aborted) return 'timeout'; let asked = false;
      try { await directLogin(t, account, password, signal, () => { asked = true; }); onSecret?.(); return 'ok'; }
      catch (e) {
        // 비밀번호가 없는 앞 조회(서비스 정보)에서 끝났으면 보낸 것이 아니다 — hostd 재시작 중의 503 이 그 호스트를 주기 재검증에서 뺐다(재현)
        const sent = asked && !neverSent(e); if (sent) onSecret?.();
        const l = signal?.aborted ? 'timeout' : loginOf(e); return !sent && l === 'error' ? 'unreachable' : l;   // 시한에 끊긴 확인은 거부가 아니다
      }
    },
  };
}

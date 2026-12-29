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
 *  · **거절의 종류는 SOAP fault 로 가른다**(v3.141 — `soapClient` 의 `err.fault`). 거절이 분명한 것만 미변경이고 나머지는 '결과 모름' 이다. 예전에는 종류 이름을
 *    문구에서 찾았는데(실제 문구에는 없다) 그래서 정책 거절도 '결과 모름' 이 되고, 확인하느라 호스트에 맞지 않는 값으로 로그인했다(그 계정의 잠금 횟수가 는다).
 *  · 확인 로그인은 **vCenter 가 지금 답하는 그 호스트의 관리 주소**로 간다 — 변경은 호스트 번호로 하는데 확인은 회차를 만들 때의 주소로 가던 판은, 그 사이 관리 주소가 바뀐 호스트의 새 비밀번호를
 *    그 주소를 이어받은 다른 호스트에 넣고 '거부됨' 으로 적었다(5차 재현 — 배포판도 같다). 물을 수 없거나(닿지 않는다 · 등록이 다른 vCenter 로 바뀌었다) 주소를 답하지 않으면(끊긴 호스트) 목록이 마지막으로 안 주소다(`targets.movedHosts`).
 *  · 점검이 이 vCenter 세션에 그 호스트의 로컬 계정을 관리할 권한이 있는지 읽는다(v3.141 — `probe().isAdmin` · 읽기만). 못 읽으면 null 이다(없다고 하지 않는다).
 */
import { neverSent } from '../util/notSent.js';
import { isTlsPeerError } from '../security/tlsTrust.js';
import { esxiNow } from './seats.js';

const ESX_ACCOUNT_RE = /^[A-Za-z_][A-Za-z0-9._-]{0,31}$/;
const HOST_REF_RE = /^host-[0-9]{1,12}$/;
/** UpdateUser 의 fault 종류 → 사유(전부 '바뀌지 않음이 분명'). 여기 없는 종류(HostCommunication · SystemError 등)는 문구가 거절을 말할 때만 미변경이다. */
const FAULT_CODE = new Map([
  ['InvalidArgument', 'policy-reject'],   // 보낸 칸은 계정 이름(형식 검사를 지났다)과 비밀번호뿐이다
  ['UserNotFound', 'account-missing'], ['NoPermission', 'vc-permission'], ['NotAuthenticated', 'vc-login'],
  ...['NotSupported', 'InvalidRequest', 'MethodNotFound', 'ManagedObjectNotFound', 'AlreadyExists'].map((k) => [k, 'change-error']),
]);
/** 호스트의 passwd 가 새 값을 거절한 문구(SystemError 로 온다 — VMware 문서 · KB 에 실린 글). password · quality 같은 넓은 낱말로 넘겨짚지 않는다. */
const REJECT_TEXT = /passwd:|authentication token manipulation|weak password|password has already been used/i;
/** 호스트의 로컬 계정을 바꾸는 데 필요한 권한(vSphere API 문서 UpdateUser). */
const MANAGE_USERS = 'Host.Local.ManageUserGroups';
/** AuthorizationManager.roleList → 역할 번호 → 그 권한이 있는가(null = 권한 칸을 읽지 못함 — 없다고 하지 않는다). */
function rolesOf(xml) {
  const m = new Map();
  for (const part of String(xml || '').split('<AuthorizationRole').slice(1)) {
    const blk = part.split('</AuthorizationRole>', 1)[0]; const id = /<roleId>(-?\d{1,10})<\/roleId>/.exec(blk)?.[1];
    if (id) m.set(id, blk.includes(`<privilege>${MANAGE_USERS}</privilege>`) ? true : blk.includes('<privilege>') ? false : null);
  }
  return m;
}
/** 호스트를 묻는 걸음의 거절 → 사유(그 밖은 접속 실패). */
const READ_CODE = new Map([['NoPermission', 'vc-permission'], ['NotAuthenticated', 'vc-login'], ['ManagedObjectNotFound', 'target-gone']]);
/** 고유 번호 둘이 **다른가**(순수) — **둘 다 알 때만** 말한다: 하나라도 모르면 다르다고 하지 않는다. 대소문자 · 앞뒤 공백은 가리지 않는다. */
export function otherId(a, b) { const id = (v) => String(v ?? '').trim().toLowerCase(); const x = id(a); const y = id(b); return !!x && !!y && x !== y; }
/**
 * 붙은 vCenter 가 회차를 만들 때의 그 vCenter 가 **아닌가**(순수 · 게스트 통로와 함께 쓴다). 등록의 주소를 다른 vCenter 로 고치면 같은 번호(moref)가 다른 VM · 다른 호스트를 가리킨다 — 그 서버의 비밀번호를 바꾼다.
 * 하나라도 모르면 막지 않는다(옛 회차 · 옛 중앙은 보내지 않는다). 접속한 쪽의 것(instanceUuid)은 로그인할 때 이미 읽은 서비스 정보에 있다 — 왕복이 늘지 않는다.
 * @param {{vcUuid?:string}} t 대상 @param {{sc?:{instanceUuid?:string}}} c 로그인된 vCenter 접속
 */
export const otherVcenter = (t, c) => otherId(t.vcUuid, c?.sc?.instanceUuid);
/** vCenter 가 답한 그 호스트의 칸 → 받은 대상(t)의 주소를 지금 것으로(`seats.esxiNow` — 관리 IP 를 답했을 때만 바꾼다). 모르면 받은 그대로. */
const atNow = (t, p) => { const at = esxiNow(t.host, /<ipAddress[^>]{0,80}>([^<]{1,64})<\/ipAddress>/.exec(String(p?.['config.network.vnic'] || '').slice(0, 50_000))?.[1], p?.name); return at ? { ...t, host: at } : t; };
/** 확인할 때 vCenter 에 주소를 묻는 시간의 끝 — 닿지 않는 vCenter 가 그 대상의 시한을 다 쓰지 않게. */
const WHERE_MS = 30_000;
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function loginOf(e) {
  if (isTlsPeerError(e)) return 'hostkey';   // 인증서를 승인하지 않은 호스트 · vCenter — 비밀번호를 보내기 전에 끊은 것('접속 실패' 와 할 일이 다르다)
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
  const roleBook = new Map();   // vcenterId → Promise<역할 표> — 통로(= 실행 묶음) 하나에서 vCenter 마다 한 번 읽는다
  /** 이 세션이 그 호스트의 로컬 계정을 관리할 수 있는가 — true | false | null(못 읽음). eff = 호스트의 effectiveRole(이 세션이 그 호스트에 가진 역할 번호들). */
  const canManage = async (c, vcenterId, eff) => {
    const ids = [...String(eff || '').slice(0, 4000).matchAll(/<int[^>]{0,60}>(-?\d{1,10})<\/int>/g)].map((x) => x[1]);
    if (!ids.length) return null;
    if (ids.includes('-1')) return true;                               // 관리자(시스템 역할 — 번호가 고정이다)
    if (!c.sc?.authorizationManager) return null;
    if (!roleBook.has(vcenterId)) roleBook.set(vcenterId, c.retrieveObjectProps('AuthorizationManager', c.sc.authorizationManager, ['roleList']).then((o) => rolesOf(o?.[0]?.props?.roleList)));
    const p = roleBook.get(vcenterId);
    let roles; try { roles = await p; } catch { if (roleBook.get(vcenterId) === p) roleBook.delete(vcenterId); return null; }
    const has = ids.map((id) => roles.get(id));
    return has.includes(true) ? true : has.every((x) => x === false) ? false : null;
  };
  const open = async (t, account, _password, { signal } = {}) => {
    const no = (login, code) => ({ login, sent: false, ...(code ? { code } : {}) });   // 이 통로의 열기는 그 계정의 값을 보내지 않는다(vCenter 에 호스트를 물을 뿐이다)
    if (!ESX_ACCOUNT_RE.test(String(account)) || !HOST_REF_RE.test(String(t.moref || ''))) return no('error');
    if (signal?.aborted) return no('timeout');
    let c; let mgr; let role; let to = t;
    try { ({ c } = await clientFor(t.vcenterId, signal)); } catch { return signal?.aborted ? no('timeout') : no('unreachable', 'vc-login'); }   // 등록 없음 · 수집 정지 · 거부 · 인증서 · 접속
    if (otherVcenter(t, c)) return no('unreachable', 'other-vcenter');
    try {
      const objs = await c.retrieveObjectProps('HostSystem', t.moref, ['configManager.accountManager', 'runtime.connectionState', 'effectiveRole', 'name', 'config.network.vnic']);
      const p = objs?.[0]?.props || {}; to = atNow(t, p);
      mgr = /^[A-Za-z0-9-]{1,64}$/.exec(String(p['configManager.accountManager'] || '').replace(/<[^>]*>/g, '').trim())?.[0] || '';
      role = p.effectiveRole;
      if (String(p['runtime.connectionState'] || '').replace(/<[^>]*>/g, '').trim() !== 'connected') return no('unreachable');
    } catch (e) { const l = signal?.aborted ? 'timeout' : loginOf(e); return no(l === 'reject' ? 'error' : l, l === 'timeout' ? '' : READ_CODE.get(e?.fault)); }   // vCenter 쪽 인증 문제는 이 계정의 거부가 아니다
    if (!mgr) return no('error');
    const session = {
      persistent: true, family: 'device', viaManager: true,
      // 사용자 목록을 따로 읽지 않는다 — 없는 계정이면 UpdateUser 가 거절한다
      async probe(accounts) { const out = {}; for (const a of accounts) out[a] = 'local'; return { accounts: out, isAdmin: await canManage(c, t.vcenterId, role) }; },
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
          if (neverSent(e)) return { ok: false, code: isTlsPeerError(e) ? 'hostkey' : 'network' };   // vCenter 에 연결조차 못 했다 — 새 값이 나가지 않았다
          const m = String(e?.message || '').slice(0, 400);
          const code = FAULT_CODE.get(e?.fault) || (REJECT_TEXT.test(m) && !/timed? ?out/i.test(m) ? 'policy-reject' : '');
          return code ? { ok: false, code } : { ok: false, unknown: true };
        }
      },
      /** 바꾼 뒤의 확인 — 방금 이 세션이 읽은 관리 주소로. */
      validate: (a, value, o) => login(to, a, value, o),
      rekey() {}, async close() {},
    };
    return { login: 'ok', session, sent: false };
  };
  /** 받은 대상의 주소를 그 호스트의 지금 관리 주소로(vCenter 에 묻는다 — 읽기 한 번). 묻지 못했으면 받은 그대로. 던지지 않는다. */
  const whereNow = async (t, signal) => {
    if (signal?.aborted || !HOST_REF_RE.test(String(t.moref || ''))) return t;
    const ask = async () => { const { c } = await clientFor(t.vcenterId, signal); return otherVcenter(t, c) ? t : atNow(t, (await c.retrieveObjectProps('HostSystem', t.moref, ['name', 'config.network.vnic']))?.[0]?.props); };
    let timer; const cut = new Promise((r) => { timer = setTimeout(r, WHERE_MS, t); });
    return Promise.race([ask().catch(() => t), cut]).finally(() => clearTimeout(timer));
  };
  /**
   * 호스트에 직접 새 값으로 로그인해 본다.
   * sent — 새 값을 실은 로그인이 나갔는가(v3.141 — 검증을 되풀이해도 되는지를 부르는 쪽이 이것으로 정한다). 보내기 전에 끝난 것이 분명할 때만 false(모르면 나갔다고 본다).
   *  비밀번호가 없는 앞 조회(서비스 정보)에서 끝났으면 보낸 것이 아니다 — hostd 재시작 중의 503 이 그 호스트를 주기 재검증에서 뺐다(재현). 그때 까닭을 모르면 '닿지 못함' 이다(값과 무관한 실패다).
   */
  async function login(t, account, password, { signal, onSecret } = {}) {
    if (typeof directLogin !== 'function' || !t.host) return { login: 'unknown', sent: false };
    if (signal?.aborted) return { login: 'timeout', sent: false };
    let asked = false;
    try { await directLogin(t, account, password, signal, () => { asked = true; onSecret?.(); }); return { login: 'ok', sent: true }; }
    catch (e) {
      const how = signal?.aborted ? 'timeout' : loginOf(e); const sent = how === 'reject' || (asked && !neverSent(e));   // 시한에 끊긴 확인은 거부가 아니다
      return { login: !sent && how === 'error' ? 'unreachable' : how, sent };
    }
  }
  return {
    kind: 'esxi', errorKinds: {}, tellsSecret: true, open, openIsAuth: false,   // 열기는 vCenter 에 호스트 연결만 묻는다 — 그 계정의 인증이 아니다(engine.verifyTarget 이 읽는다)
    /** 검증 · 재검증 — 주소만 vCenter 에 묻고(값은 보내지 않는다) 로그인은 호스트에 바로 한다. 묻지 못하면 받은 주소로. */
    async validate(t, account, password, o = {}) { return login(await whereNow(t, o.signal), account, password, o); },
  };
}

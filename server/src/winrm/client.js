/**
 * winrm/client.js — WinRM HTTPS(5986) + NTLMv2 로 PowerShell 하나를 돌리고 출력을 받는다(서버 접속 3단계 · 설계 docs/design/server-access ④).
 *
 * 흐름(연결 하나 — NTLM 은 연결 단위 인증이라 같은 TCP 연결에서 이어야 한다):
 *   ① TLS 연결 · 서버 인증서 판정(security/tlsTrust.deviceTlsConnect — CA 체인 또는 장비 신뢰의 승인 지문. **판정 전에는 아무 바이트도 보내지 않는다**)
 *   ② POST /wsman (본문 없음) + `Authorization: Negotiate <NEGOTIATE>` → 401 + CHALLENGE
 *   ③ 같은 연결로 Create(셸) 본문 + `Authorization: Negotiate <AUTHENTICATE>`(NTLMv2 · MIC · 서버 인증서 채널 바인딩) → 200 + ShellId
 *   ④ Command → Receive(Done 까지) → Signal · Delete. 인증이 거부되면(두 번째 401) **다시 시도하지 않는다**(계정 잠금 방지 — 호출부가 계정 단위 정지).
 * 시한: 호출부의 signal(장비 시한)이 오면 연결째 끊는다. 출력은 상한(maxBytes)에서 자른다(넘치면 실패 — 잘린 출력을 값으로 쓰지 않는다).
 * HTTP(5985)는 쓰지 않는다 — 메시지 봉인(Sealing)을 구현하지 않았다(ntlm.js 머리말). 인증서 판정 모드는 장비 수집기와 같은 env 규칙(WINRM_TLS_VERIFY).
 * ⚠ 실제 Windows 서버로는 아직 확인하지 못했다(정직 기록 — 설계 README §7). 시험은 같은 규격으로 만든 가짜 WinRM 서버로 한다.
 */
import { Agent, request } from 'undici';
import * as NTLM from './ntlm.js';
import * as WS from './wsman.js';
import { deviceTlsConnect, unwrapTlsPeer } from '../security/tlsTrust.js';
import { sendGate } from '../util/sendGuard.js';
import { withSsrfLookup } from '../util/ssrfLookup.js';   // DNS 리바인딩 차단(다른 장비 클라이언트와 같은 연결 옵션)
import { octalHost, OCTAL_HOST_TEXT } from '../util/ipv4.js';

export const WINRM_PORT = 5986;
/**
 * 인증서는 믿었지만(TLS 판정 통과) 그 서명 알고리즘으로 채널 바인딩 해시를 정할 수 없어 AUTHENTICATE 를 보내지 않은 경우(`cbt` — RFC 5929 4.1 · Ed25519 · RSASSA-PSS 등).
 *   장비 신뢰 승인으로는 풀리지 않는다 — ‘승인하세요’ 로 안내하면 이미 승인한 사람이 같은 곳을 맴돈다(136회차).
 */
export const WINRM_CBT_REASON = 'WinRM 서버 인증서의 서명 알고리즘(Ed25519 · RSASSA-PSS 등)으로는 채널 바인딩 값을 정할 수 없어 비밀번호를 보내지 않았습니다 — 장비 신뢰 승인으로는 풀리지 않습니다. WinRM 인증서를 RSA · ECDSA(SHA-256 계열) 서명 인증서로 바꾸세요.';
/** NTLM 에 보낼 계정명 · 도메인(로그인 이름 하나에서 — keyStore.loginNameOf 의 두 꼴): DOMAIN\user → (user, DOMAIN) · user@dom → (user@dom, '') · 로컬 → (user, ''). */
export function ntlmNameOf(loginName) {
  const s = (typeof loginName === 'string' ? loginName : loginName == null ? '' : String(loginName)).slice(0, 300).trim();
  const i = s.indexOf('\\');
  if (i > 0) return { username: s.slice(i + 1), domain: s.slice(0, i) };
  return { username: s, domain: '' };
}
const MAX_STDIN = 64 * 1024;
// 응답 하나의 상한 — 청한 MaxEnvelopeSize(512KB · wsman.envelope)보다 조금 크게(v3.25 3단계 반증 F5: 4MB 응답 하나를 읽는 데 0.2~0.5초 — 이벤트 루프)
const MAX_RESPONSE = 640 * 1024;
/** Receive 시한 Fault(아직 출력 없음)를 다시 받는 횟수 상한 · Receive 전체 횟수 상한 — 넘치면 실패(성공으로 돌려주지 않는다 · F5 · F6). */
const MAX_RECEIVE_TIMEOUTS = 60;
const MAX_RECEIVES = 400;
/** 접속처 글자 — 이름 · IPv4 · IPv6(괄호 없이)만(URL 을 글자로 만들 때 '@' · '#' · '/' 가 접속처를 바꾸지 않게 · F10). */
const HOST_RE = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62}))*|[0-9A-Fa-f:.]{2,45})$/;

/** 이 모듈의 오류 — kind 로 호출부가 가른다(auth-rejected 는 인증 정지 · 계정 단위 정지 대상). */
export class WinrmError extends Error {
  constructor(kind, message) { super(message); this.name = 'WinrmError'; this.kind = kind; }
}

/**
 * 장비 TLS 판정을 거치는 connect(호출마다 — 세션을 이어 쓰지 않으니 기억할 것도 없다) — `tls` 는 호출부가 `withSsrfLookup` 으로 감싼 옵션(DNS 리바인딩 차단 · ssrfAgents2537 스윕).
 *   TLS 세션을 이어 쓰지 않는다(resume:false — 채널 바인딩에 연결마다 서버 인증서가 필요하다 · 이어 쓴 세션은 인증서를 주지 않는다 · 실측).
 */
const winrmTlsConnect = (tls) => deviceTlsConnect({ subsystem: 'winrm', envKey: 'WINRM_TLS_VERIFY', envRaw: process.env.WINRM_TLS_VERIFY, label: 'Windows 원격 관리(WinRM)', tls, resume: false });
/**
 * 연결 하나만 허락하고(두 번째 연결은 바이트 0 으로 거절 — 반증 F1) 판정을 통과한 소켓의 서버 인증서(DER)를 st.certDer 에 남긴다.
 *   인증서를 못 꺼내면(이어 쓴 세션 등) 채널 바인딩이 0 이 되어 확장 보호(EPA)를 켠 서버가 거부한다 — 비밀번호를 보내기 전에 끊는다.
 */
function guardedConnect(base, st) {
  return (opts, cb) => {
    st.connects += 1;
    if (st.connects > 1) return cb(new WinrmError('connection-split', 'WinRM 연결이 끊겨 다시 붙어야 합니다 — NTLM 은 연결 단위 인증이라 이번 읽기를 그만둡니다(로그인 거부가 아닙니다).'));
    return base(opts, (err, socket) => {
      if (!err && socket && typeof socket.getPeerCertificate === 'function') { try { st.certDer = socket.getPeerCertificate(false)?.raw || null; } catch { st.certDer = null; } }
      if (!err && socket && !st.certDer) { try { socket.destroy(); } catch { /* */ } return cb(new WinrmError('tls-peer', 'WinRM 서버 인증서를 꺼내지 못해(채널 바인딩) 연결하지 않았습니다.')); }
      return cb(err, socket);
    });
  };
}

async function readBody(res, max = MAX_RESPONSE) {
  const chunks = []; let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > max) { try { res.body.destroy(); } catch { /* */ } throw new WinrmError('too-large', `WinRM 응답이 ${Math.round(max / 1024)}KB 를 넘었습니다`); }
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}
const negotiateOf = (headers) => {
  const h = headers['www-authenticate'];
  const list = Array.isArray(h) ? h : (h ? [h] : []);
  for (const v of list) { const m = /^(?:Negotiate|NTLM)\s+([A-Za-z0-9+/=]{20,8192})\s*$/i.exec(String(v).trim()); if (m) return Buffer.from(m[1], 'base64'); }
  return null;
};

/**
 * PowerShell 명령 하나를 돌린다.
 * @param {{host:string, port?:number, username:string, domain?:string, password:string, command:string, args?:string[], timeoutMs?:number, signal?:AbortSignal, maxBytes?:number}} o
 *   username · domain — NTLM 에는 계정명과 도메인을 따로 보낸다(로컬 계정은 도메인 '.' 이 아니라 빈 값 — 서버가 자기 이름으로 본다).
 * @returns {Promise<{stdout:string, stderr:string, exitCode:number|null, ms:number}>}
 */
/** WinRM(WS-Man) 응답 봉투 표지 — SOAP 1.2 이름공간 또는 WSManFault(앞 4KB 만 본다 — 선형). */
const SOAP12_RE = /http:\/\/www\.w3\.org\/2003\/05\/soap-envelope|WSManFault/;

export async function winrmRun({ host, port = WINRM_PORT, username, domain = '', password, command, args = [], timeoutMs = 60_000, signal, maxBytes = 1024 * 1024, stderrMax = 4000, stdin = null, onPasswordSent = null, maySend = null } = {}) {
  if (!host || !username || typeof password !== 'string' || !password) throw new WinrmError('no-secret', 'WinRM 접속에는 계정과 비밀번호가 필요합니다(키 로그인은 SSH 방식에서만 됩니다).');
  if (!HOST_RE.test(String(host)) || String(host).length > 253) throw new WinrmError('bad-host', 'WinRM 접속처 글자가 올바르지 않습니다.');
  if (octalHost(host)) throw new WinrmError('bad-host', OCTAL_HOST_TEXT);
  // v3.93 표준 입력(선택): 명령줄에 실으면 안 되는 값(비밀번호)을 넘기는 길 — 문자열 · Buffer 만, 64KB 까지. 주지 않으면 예전과 같은 요청을 보낸다.
  const stdinBuf = stdin == null ? null : Buffer.isBuffer(stdin) ? stdin : typeof stdin === 'string' ? Buffer.from(stdin, 'utf8') : undefined;
  if (stdinBuf === undefined || (stdinBuf && stdinBuf.length > MAX_STDIN)) throw new WinrmError('bad-stdin', 'WinRM 표준 입력은 64KB 까지의 글자여야 합니다.');
  const t0 = Date.now();
  // 연결 하나만(NTLM 연결 단위 인증) · 판정을 통과한 소켓의 인증서를 채널 바인딩에 쓴다.
  //   v3.25 3단계 반증 F1(재현): undici `connections: 1` 은 끊긴 뒤 **다시 연결하는 것**을 막지 않는다 — 인증 뒤 끊기면 다음 요청이 인증 없이 새 연결로 가 401 을 받아
  //   ‘로그인 거부’ → 계정 정지가 됐고, CHALLENGE 뒤 끊기면 AUTHENTICATE 가 다른 연결로 갔다. 두 번째 연결은 바이트를 보내기 전에 거절한다(guardedConnect).
  const st = { connects: 0, certDer: null };
  const agent = new Agent({ connections: 1, pipelining: 1, keepAliveTimeout: 30_000, bodyTimeout: timeoutMs, headersTimeout: Math.min(timeoutMs, 60_000),
    connect: guardedConnect(winrmTlsConnect(withSsrfLookup({})), st) });
  const ac = new AbortController();
  // 시한 · 호출부 취소가 오면 연결째 끊는다 — undici 는 연결(TLS 핸드셰이크) 중인 요청의 abort 를 그 연결이 끝날 때까지 미룬다(실측: 1.5초 시한이 10.5초에 끝남).
  //   Agent 를 부수면 호출은 바로 끝난다. 다만 핸드셰이크 중이던 소켓 자체는 연결 시한(약 10초)에 닫힌다(반증 F7 — 비밀은 그 소켓으로 나가지 않는다).
  const kill = (reason) => { if (!ac.signal.aborted) ac.abort(reason); agent.destroy(reason).catch(() => {}); };
  const onAbort = () => kill(signal?.reason instanceof WinrmError ? signal.reason : new WinrmError('timeout', 'WinRM 시한 초과(호출부 취소)'));
  if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
  const timer = setTimeout(() => kill(new WinrmError('timeout', `WinRM 시한 초과(${Math.round(timeoutMs / 1000)}초)`)), timeoutMs);
  timer.unref?.();
  const url = `https://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${Number(port) || WINRM_PORT}/wsman`;
  const post = async (body, auth) => {
    try {
      const res = await request(url, { method: 'POST', dispatcher: agent, signal: ac.signal,
        headers: { 'content-type': 'application/soap+xml;charset=UTF-8', 'user-agent': 'portal-winrm/1', ...(auth ? { authorization: auth } : {}) }, body: body || '' });
      const text = await readBody(res);
      return { status: res.statusCode, headers: res.headers, text };
    } catch (e) {
      const ex = unwrapTlsPeer(e);
      if (ex?.name === 'TlsPeerError') throw new WinrmError('tls-peer', ex.message);
      if (ex instanceof WinrmError) throw ex;
      for (let c = e, i = 0; c && i < 6; c = c.cause, i += 1) if (c instanceof WinrmError) throw c;   // connect 단계에서 던진 우리 오류(연결 갈림 등)
      if (ac.signal.aborted) throw (ac.signal.reason instanceof WinrmError ? ac.signal.reason : new WinrmError('timeout', 'WinRM 시한 초과'));
      throw new WinrmError('connect', `WinRM 에 접속하지 못했습니다(${String(ex?.code || ex?.message || ex).replace(/\s+/g, ' ').slice(0, 120)})`);
    }
  };
  const call = async (action, body, { selector = '', options = '' } = {}, auth = '') => {
    const r = await post(WS.envelope({ to: url, action, selector, body, options, timeoutS: Math.max(5, Math.floor(timeoutMs / 1000) - 2) }), auth);
    // 로그인 거부는 **AUTHENTICATE 를 실은 요청**의 401 만이다(F1) — 그 뒤의 401 은 세션을 잃은 것(로그인 거부로 계정을 멈추지 않는다)
    // 2회차 보안 H1(WinRM): AUTHENTICATE 를 실은 요청이 401 이 아닌 4xx · 5xx(원격 셸 꺼짐 · 셸 수 상한 Fault 등)면 비밀번호는 받아들여졌다 — 로그인 성공으로 친다.
    //   3회차 W3-2(재현 — 앞단 502/503 이 맨 앞이면 틀린 비밀번호 4회): **WS-Man SOAP Fault 일 때만**(WinRM 서비스가 인증 뒤 답한 것). 맨 4xx · 5xx(프록시 · 부하분산 · 게이트웨이)는
    //   비밀번호를 검증했는지 모른다 — 로그인 성공으로 치지 않는다(판정 전 실패 = passwordSent 로 남는다).
    //   4회차 R4W-4: WinRM 은 SOAP 1.2 — 그 봉투 이름공간이나 WSManFault 가 있을 때만(앞단의 SOAP 1.1 Fault 는 아니다)
    if (auth && r.status >= 400 && r.status !== 401 && WS.faultReason(r.text) && SOAP12_RE.test(r.text.slice(0, 4096))) loggedIn = true;
    if (r.status === 401 && auth) {
      // 점검 1회차 R1(추정 — 실제 Windows 미확인): 비밀번호는 맞고 WinRM 권한(Remote Management Users · 원격 UAC)이 없을 때도 이 자리에서 401 이 올 수 있다 —
      //   계정 잠금이 더 위험하므로 판정은 그대로(거부 · 정지)이고, 본문에 Fault 사유가 있으면 붙여 사람이 가를 수 있게 한다(faultWhy).
      const e = new WinrmError('auth-rejected', 'authentication failed — WinRM 이 로그인을 거부했습니다(다시 시도하지 않습니다).');
      const why = WS.faultReason(r.text);
      if (why) e.faultWhy = why.slice(0, 200);
      throw e;
    }
    if (r.status === 401) throw new WinrmError('session-lost', 'WinRM 인증 세션을 잃었습니다(로그인 거부가 아닙니다).');
    if (r.status >= 400) {
      const why = WS.faultReason(r.text);
      if (action === WS.ACTION.receive && WS.isReceiveTimeout(r.text)) return { timeout: true, text: r.text };
      throw new WinrmError('fault', `WinRM 오류(HTTP ${r.status})${why ? ` — ${why}` : ''}`);
    }
    return { text: r.text };
  };
  let loggedIn = false; let authSent = false;
  try {
    // ② NEGOTIATE — 본문 없는 요청에 인증 머리만(대부분의 서버가 401 + CHALLENGE 로 답한다)
    const neg = NTLM.negotiateMessage();
    const r1 = await post('', `Negotiate ${neg.toString('base64')}`);
    if (r1.status !== 401) throw new WinrmError('fault', `WinRM 이 NTLM 협상에 답하지 않았습니다(HTTP ${r1.status}) — Negotiate 인증이 꺼져 있을 수 있습니다.`);
    const chBuf = negotiateOf(r1.headers);
    if (!chBuf) throw new WinrmError('fault', 'WinRM 이 NTLM CHALLENGE 를 주지 않았습니다(Negotiate · NTLM 인증이 꺼져 있거나 Kerberos 만 허용 — Kerberos 는 지원하지 않습니다).');
    let ch;
    try { ch = NTLM.readChallenge(chBuf); } catch (e) { throw new WinrmError('fault', String(e?.message || e)); }
    let message;
    try { ({ message } = NTLM.authenticateMessage({ user: username, domain, password, negotiate: neg, challenge: ch, certDer: st.certDer })); }
    catch (e) { throw new WinrmError('cbt', String(e?.message || e).slice(0, 200)); }   // 채널 바인딩을 정할 수 없으면 AUTHENTICATE 를 보내지 않는다(F2)
    // ③ AUTHENTICATE 와 함께 셸 만들기(같은 연결) — 이 요청부터 비밀번호(NTLMv2 응답)가 나간다(2회차 B1: 판정 전 시한이면 passwordSent)
    sendGate(maySend)?.ask();   // 아직 보내도 되는가(util/sendGuard.js) — 아니면 보내지 않고 던진다
    authSent = true; try { onPasswordSent?.(); } catch { /* 알림 실패는 접속을 바꾸지 않는다 */ }
    const created = await call(WS.ACTION.create, WS.createShellBody(), { options: WS.CREATE_OPTIONS }, `Negotiate ${message.toString('base64')}`);
    // 점검 1회차 R2: AUTHENTICATE 를 실은 요청이 401 이 아니면 비밀번호는 받아들여졌다 — 그 뒤의 실패(시한 · 상한 · Fault · 세션 잃음)는 afterLogin 을 단다.
    //   계정 탐침(accountGate)은 이것을 ‘성공’ 으로 본다(예전에는 ‘모름’ 이라 같은 계정 서버들을 하나씩 직렬로 돌렸다 — 3대 15초 · 50대면 약 50분).
    // 4회차 R4W-5: 200 SOAP 1.2 응답이면 인증은 됐다(ShellId 를 못 읽는 파서 어긋남을 ‘송신 뒤 판정 모름’ 으로 두지 않는다)
    if (SOAP12_RE.test(String(created.text || '').slice(0, 4096))) loggedIn = true;
    const shellId = WS.parseShellId(created.text);
    loggedIn = true;   // 3회차 W3-2: ShellId 를 받은 뒤에만(SOAP 아닌 200 — 앞단 장비 — 은 로그인 성공이 아니다)
    let commandId = '';
    try {
      const cmd = await call(WS.ACTION.command, WS.commandBody(command, args), { selector: shellId, options: stdinBuf ? WS.COMMAND_OPTIONS_PIPE : WS.COMMAND_OPTIONS });
      commandId = WS.parseCommandId(cmd.text);
      // 표준 입력은 한 번에 보내고 닫는다 — 실패하면 명령이 값을 받았는지 모른다(호출부가 '결과 모름' 으로 다룬다). 다시 보내지 않는다.
      if (stdinBuf) await call(WS.ACTION.send, WS.sendBody(commandId, stdinBuf), { selector: shellId });
      const out = { stdout: [], stderr: [], n: 0 };
      let exitCode = null; let done = false; let waits = 0;
      for (let i = 0; i < MAX_RECEIVES && !done; i += 1) {
        const rr = await call(WS.ACTION.receive, WS.receiveBody(commandId), { selector: shellId });
        if (rr.timeout) { waits += 1; if (waits > MAX_RECEIVE_TIMEOUTS) throw new WinrmError('timeout', 'WinRM 명령이 끝나지 않았습니다(출력 없음 시한이 계속됨).'); continue; }
        const p = WS.parseReceive(rr.text);
        for (const k of ['stdout', 'stderr']) for (const b of p[k]) { out.n += b.length; if (out.n > maxBytes) throw new WinrmError('too-large', `출력이 ${Math.round(maxBytes / 1024)}KB 를 넘었습니다`); out[k].push(b); }
        if (p.done) { exitCode = p.exitCode; done = true; }
      }
      // 끝(Done)을 받지 못했으면 실패다 — 받은 만큼을 성공으로 돌려주지 않는다(F6 · ‘전부 아니면 실패’)
      if (!done) throw new WinrmError('timeout', 'WinRM 명령의 끝(Done)을 받지 못했습니다.');
      return { stdout: Buffer.concat(out.stdout).toString('utf8'), stderr: Buffer.concat(out.stderr).toString('utf8').slice(0, Number(stderrMax) > 0 ? Number(stderrMax) : 4000), exitCode, ms: Date.now() - t0 };   // 2회차(WinRM W2-4): 호출부 상한(코어 stderrMax)
    } finally {
      // 정리 — 실패해도 결과를 바꾸지 않는다(시한이 이미 지났으면 하지 않는다)
      if (!ac.signal.aborted) {
        if (commandId) await call(WS.ACTION.signal, WS.signalBody(commandId), { selector: shellId }).catch(() => {});
        await call(WS.ACTION.delete, '', { selector: shellId }).catch(() => {});
      }
    }
  } catch (e) {
    if (loggedIn && e && typeof e === 'object') { try { e.afterLogin = true; } catch { /* 고정된 객체 — 표시 없이 던진다 */ } }
    // 3회차 W3-1(재현): connection-split 은 두 번째 연결에 바이트 0 — AUTHENTICATE 가 나가지 않았다(undici 는 이미 쓴 POST 를 새 연결로 다시 보내지 않는다) — 송신 표시를 달지 않는다
    else if (authSent && e && typeof e === 'object' && e.kind !== 'auth-rejected' && e.kind !== 'connection-split') { try { e.passwordSent = true; } catch { /* 표시 없이 던진다 */ } }
    // 4회차 R4W-3: AUTHENTICATE 전의 설정 실패(인증서 미승인 · 채널 바인딩 · NTLM 꺼짐 Fault)는 ‘닿지 않음’ 이 아니다 — 계정 탐침의 ‘모름’ 연속에 세지 않게
    if (!authSent && e && typeof e === 'object' && (e.kind === 'tls-peer' || e.kind === 'cbt' || e.kind === 'fault')) { try { e.preAuthConfig = true; } catch { /* */ } }
    throw e;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
    agent.destroy().catch(() => {});
  }
}

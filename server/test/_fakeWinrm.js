/**
 * test/_fakeWinrm.js — 가짜 WinRM 서버(HTTPS + NTLMv2 서버 쪽 검증 · 연결 단위 인증). `winrm326.test.js` 에서 옮겼다(v3.93 — pwrotate WinRM 통로 시험과 함께 쓴다).
 * NTProofStr · MIC · 채널 바인딩을 서버가 다시 계산해 대조한다 — 클라이언트 계산이 틀리면 거부된다. ⚠ 실제 Windows 가 아니다.
 * v3.93: 명령(Command)의 명령줄 · 옵션과 표준 입력(Send)을 기록하고, `handler(cmd)` 가 있으면 그 반환값을 표준 출력으로 돌려준다.
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const pem = (n) => fs.readFileSync(path.join(HERE, 'fixtures', 'rvI-tls', n));
const N = await import('../src/winrm/ntlm.js');
const WS = await import('../src/winrm/wsman.js');

const SIG = Buffer.from('NTLMSSP\0', 'latin1');
function challengeMsg(serverChallenge, { withTs = true } = {}) {
  const pairs = [{ id: N.AV.NB_DOMAIN, value: Buffer.from('CORP', 'utf16le') }, { id: N.AV.NB_COMPUTER, value: Buffer.from('FILE01', 'utf16le') }];
  if (withTs) pairs.push({ id: N.AV.TIMESTAMP, value: N.fileTime(Date.now()) });
  pairs.push({ id: N.AV.EOL, value: Buffer.alloc(0) });
  const ti = N.avPairsBuffer(pairs);
  const name = Buffer.from('CORP', 'utf16le');
  const head = 56;
  const b = Buffer.alloc(head + name.length + ti.length);
  SIG.copy(b, 0); b.writeUInt32LE(2, 8);
  b.writeUInt16LE(name.length, 12); b.writeUInt16LE(name.length, 14); b.writeUInt32LE(head, 16);
  b.writeUInt32LE((N.NEGOTIATE_FLAGS | N.FLAGS.TARGET_INFO) >>> 0, 20);
  serverChallenge.copy(b, 24);
  b.writeUInt16LE(ti.length, 40); b.writeUInt16LE(ti.length, 42); b.writeUInt32LE(head + name.length, 44);
  name.copy(b, head); ti.copy(b, head + name.length);
  return b;
}
const fieldOf = (m, at) => m.subarray(m.readUInt32LE(at + 4), m.readUInt32LE(at + 4) + m.readUInt16LE(at));
/** 서버 쪽 검증 — NTProofStr(비밀번호를 아는 서버가 다시 계산) · MIC · 채널 바인딩(서버 인증서). */
function verifyAuth({ neg, chal, auth, accounts, certDer }) {
  if (!auth.subarray(0, 8).equals(SIG) || auth.readUInt32LE(8) !== 3) return 'not-type3';
  const nt = fieldOf(auth, 20); const dom = fieldOf(auth, 28).toString('utf16le'); const user = fieldOf(auth, 36).toString('utf16le');
  const pw = accounts[`${dom.toLowerCase()}\\${user.toLowerCase()}`] ?? accounts[user.toLowerCase()];
  if (pw == null) return 'no-user';
  const ntHash = N.ntowfv2(user, dom, pw);
  const proof = nt.subarray(0, 16); const blob = nt.subarray(16);
  const expect = crypto.createHmac('md5', ntHash).update(Buffer.concat([chal.subarray(24, 32), blob])).digest();
  if (!crypto.timingSafeEqual(proof, expect)) return 'bad-proof';
  const ti = N.parseAvPairs(blob.subarray(28, blob.length - 4));
  const cb = ti.find((p) => p.id === N.AV.CHANNEL_BINDINGS);
  if (!cb || !cb.value.equals(N.channelBindingHash(certDer))) return 'bad-cbt';
  const sbk = crypto.createHmac('md5', ntHash).update(proof).digest();
  const zeroed = Buffer.from(auth); zeroed.fill(0, 72, 88);
  const mic = crypto.createHmac('md5', sbk).update(Buffer.concat([neg, chal, zeroed])).digest();
  if (!mic.equals(auth.subarray(72, 88))) return 'bad-mic';
  return 'ok';
}
const b64 = (s) => Buffer.from(s).toString('base64');
export async function fakeWinrm({ cert = 'server-ok', accounts = { 'corp\\svc': 'Right-1' }, stdout = 'hello from windows\r\n', exitCode = 0, receiveTimeouts = 0, hugeOutput = 0, dropAfterCreate = false, neverDone = false, rejectAfterAuth = false, closeAfterChallenge = false, gatewayOnAuth = 0, faultOnCreate = false, handler = null, gatewaySoap11 = false, createWeird = false, authDelayMs = 0 } = {}) {
  const st = { conns: 0, auths: [], authHeaders: 0, requests: [], receiveTimeouts: 0, commands: [], sends: [] };
  const certDer = new crypto.X509Certificate(pem(`${cert}.crt`)).raw;
  const srv = https.createServer({ key: pem(`${cert}.key`), cert: pem(`${cert}.crt`) }, (req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const sock = req.socket;
      const a = /^Negotiate (\S+)$/.exec(req.headers.authorization || '');
      if (a) st.authHeaders += 1;
      st.requests.push({ url: req.url, auth: !!a, action: /<a:Action[^>]{0,80}>([^<]{1,200})</.exec(body)?.[1] || '' });
      if (!sock.ntlmOk) {
        if (!a) { res.writeHead(401, { 'www-authenticate': 'Negotiate' }); return res.end(); }
        const m = Buffer.from(a[1], 'base64');
        if (m.readUInt32LE(8) === 1) {
          sock.neg = m; sock.chal = challengeMsg(crypto.randomBytes(8));
          res.writeHead(401, { 'www-authenticate': `Negotiate ${sock.chal.toString('base64')}`, ...(closeAfterChallenge ? { connection: 'close' } : {}) }); return res.end();
        }
        if (authDelayMs && !req.waited) { req.waited = true; return setTimeout(() => req.emit('end'), authDelayMs); }   // 비밀번호를 받은 뒤 늦게 답한다
        // 3회차 W3-2: 비밀번호를 검증하지 않는 앞단(게이트웨이)이 AUTHENTICATE 요청에 맨 5xx 를 준다
        if (gatewayOnAuth) { st.auths.push('not-verified'); res.writeHead(gatewayOnAuth, { 'content-type': 'text/html' }); return res.end('<html>Bad Gateway</html>'); }
        // 4회차 R4W-4: 검증하지 않는 앞단이 SOAP 1.1 Fault 로 503
        if (gatewaySoap11) { st.auths.push('not-verified'); res.writeHead(503, { 'content-type': 'text/xml' }); return res.end('<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><soap:Fault><faultcode>soap:Server</faultcode><faultstring>busy</faultstring></soap:Fault></soap:Body></soap:Envelope>'); }
        const v = verifyAuth({ neg: sock.neg, chal: sock.chal, auth: m, accounts, certDer });
        st.auths.push(v);
        if (v !== 'ok') { res.writeHead(401, { 'www-authenticate': 'Negotiate' }); return res.end(); }
        sock.ntlmOk = true; sock.user = fieldOf(m, 36).toString('utf16le');
        // 3회차 W3-2: 인증 뒤 WinRM 서비스가 셸 만들기를 SOAP Fault 로 거절(원격 셸 꺼짐 등) — 비밀번호는 받아들여졌다
        if (faultOnCreate) { res.statusCode = 500; res.setHeader('content-type', 'application/soap+xml;charset=UTF-8'); return res.end('<s:Envelope><s:Body><s:Fault><s:Reason><s:Text>The WS-Management service cannot process the request. Remote shell access is not allowed.</s:Text></s:Reason><s:Detail><f:WSManFault Code="2150858843"/></s:Detail></s:Fault></s:Body></s:Envelope>'); }
      }
      const action = /<a:Action[^>]{0,80}>([^<]{1,200})</.exec(body)?.[1] || '';
      if (rejectAfterAuth && action === WS.ACTION.command) { res.writeHead(401, { 'www-authenticate': 'Negotiate' }); return res.end(); }   // 같은 연결에서 세션을 잃음(서버 쪽 만료 흉내)
      res.setHeader('content-type', 'application/soap+xml;charset=UTF-8');
      if (action === WS.ACTION.create && createWeird) { res.end('<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><x:Odd>no shell id here</x:Odd></s:Body></s:Envelope>'); return undefined; }   // 4회차 R4W-5
      if (action === WS.ACTION.create) { res.setHeader('connection', dropAfterCreate ? 'close' : 'keep-alive'); res.end('<s:Envelope><s:Body><rsp:Shell><rsp:ShellId>11111111-2222-3333-4444-555555555555</rsp:ShellId></rsp:Shell></s:Body></s:Envelope>'); return undefined; }
      if (action === WS.ACTION.command) {
        // v3.93: 명령줄 · 옵션을 기록한다(표준 입력으로 가야 할 값이 명령줄에 실리지 않았는지 시험이 본다)
        const un = (x) => x.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
        sock.cmd = { user: sock.user, command: un(/<rsp:Command>([^<]*)</.exec(body)?.[1] || ''), args: [...body.matchAll(/<rsp:Arguments>([^<]*)</g)].map((x) => un(x[1])), pipe: /WINRS_CONSOLEMODE_STDIN">FALSE</.test(body), stdin: null, raw: body };
        st.commands.push(sock.cmd);
      }
      if (action === WS.ACTION.send) {
        const sm = /<rsp:Stream Name="stdin" CommandId="[^"]*"( End="true")?>([^<]*)</.exec(body);
        if (sock.cmd && sm) { sock.cmd.stdin = Buffer.from(sm[2], 'base64').toString('utf8'); sock.cmd.end = !!sm[1]; }
        st.sends.push(body);
        return res.end('<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><rsp:SendResponse/></s:Body></s:Envelope>');
      }
      if (action === WS.ACTION.command) return res.end('<s:Envelope><s:Body><rsp:CommandResponse><rsp:CommandId>AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE</rsp:CommandId></rsp:CommandResponse></s:Body></s:Envelope>');
      if (action === WS.ACTION.receive) {
        if (st.receiveTimeouts < receiveTimeouts) { st.receiveTimeouts += 1; res.statusCode = 500; return res.end('<s:Envelope><s:Body><s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text>timed out</s:Text></s:Reason><s:Detail><w:TimedOut/></s:Detail></s:Fault></s:Body></s:Envelope>'); }
        if (neverDone) return res.end('<s:Envelope><s:Body><rsp:ReceiveResponse><rsp:Stream Name="stdout" CommandId="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE">eA==</rsp:Stream></rsp:ReceiveResponse></s:Body></s:Envelope>');
        const out = hugeOutput ? 'x'.repeat(hugeOutput) : handler ? String(handler(sock.cmd || {}) ?? '') : stdout;
        return res.end(`<s:Envelope><s:Body><rsp:ReceiveResponse><rsp:Stream Name="stdout" CommandId="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE">${b64(out)}</rsp:Stream><rsp:Stream Name="stderr" CommandId="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE"></rsp:Stream><rsp:CommandState CommandId="AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE" State="http://schemas.microsoft.com/wbem/wsman/1/windows/shell/CommandState/Done"><rsp:ExitCode>${exitCode}</rsp:ExitCode></rsp:CommandState></rsp:ReceiveResponse></s:Body></s:Envelope>`);
      }
      return res.end('<s:Envelope><s:Body/></s:Envelope>');
    });
  });
  srv.on('connection', () => { st.conns += 1; });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { port: srv.address().port, st, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }) };
}


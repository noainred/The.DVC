/**
 * test/_fakeVcenter.js — 시험용 가짜 vCenter(SOAP + REST · 127.0.0.1 · 기본은 HTTP 평문, `tls:{key,cert}` 를 주면 HTTPS). 실제 수집 함수(collectFromVCenter)가 끝까지 돌 만큼만 답한다.
 *
 * 쓰는 쪽은 `SSRF_ALLOW_LOOPBACK=true` 여야 한다(수집기가 루프백 주소를 거절하지 않게). 수집 작업자 프로세스도 이 서버에 붙는다(같은 서버 · 다른 프로세스).
 * 인벤토리: 호스트 hosts 개 · VM vms 개(이름에 tag 가 들어간다 — vCenter 마다 다른 값이 돌아오는지 본다).
 * 훅: login(요청마다 불린다 — [상태, 본문] 을 돌려주면 그것으로 답한다) · slowMs(인벤토리 응답을 늦춘다) · hang(인벤토리에 답하지 않는다).
 * 세는 것: st.soap · st.rest · st.logins · st.inventory(인벤토리 조회 수 — 수집 1회에 1번) · st.aborted(답하기 전에 끊긴 요청).
 */
import http from 'node:http';
import https from 'node:https';

export const env = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`;
export const fault = (str, type) => env(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${str}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const SC = env('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><about><version>8.0.2</version></about></returnval></RetrieveServiceContentResponse>');
const ps = (n, v) => `<propSet><name>${n}</name><val>${v}</val></propSet>`;

export function inventoryXml({ tag = 'x', hosts = 1, vms = 2 } = {}) {
  let body = '';
  for (let h = 1; h <= hosts; h += 1) {
    body += `<objects><obj type="HostSystem">host-${h}</obj>${ps('name', `esx-${tag}-${h}`)}${ps('runtime.connectionState', 'connected')}${ps('summary.hardware.numCpuCores', '32')}${ps('summary.hardware.cpuMhz', '2000')}${ps('summary.hardware.memorySize', '274877906944')}</objects>`;
  }
  for (let v = 1; v <= vms; v += 1) {
    body += `<objects><obj type="VirtualMachine">vm-${v}</obj>${ps('name', `vm-${tag}-${v}`)}${ps('runtime.host', `host-${((v - 1) % hosts) + 1}`)}${ps('runtime.powerState', 'poweredOn')}${ps('summary.config.numCpu', '4')}</objects>`;
  }
  return env(`<RetrievePropertiesExResponse xmlns="urn:vim25"><returnval>${body}</returnval></RetrievePropertiesExResponse>`);
}

/** @returns {Promise<{host:string, port:number, st:object, opts:object, close:()=>Promise<void>}>} opts 는 살아 있는 동안 바꿀 수 있다(slowMs · hang · login). */
export async function startFakeVcenter(initial = {}) {
  const { tls = null, ...rest } = initial;
  const opts = { tag: 'x', hosts: 1, vms: 2, slowMs: 0, hang: false, login: null, ...rest };
  const st = { soap: 0, rest: 0, logins: 0, inventory: 0, aborted: 0 };
  const sockets = new Set();
  const handler = (req, res) => {
    let b = '';
    let answered = false;
    res.on('close', () => { if (!answered) st.aborted += 1; });
    const end = (code, body, headers = {}) => { answered = true; res.writeHead(code, { 'content-type': 'text/xml', ...headers }); res.end(body); };
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      if (req.url === '/sdk') {
        st.soap += 1;
        if (b.includes('<RetrieveServiceContent')) return end(200, SC);
        if (b.includes('<Login ')) {
          st.logins += 1;
          const own = opts.login ? opts.login(b) : null;
          if (own) return end(own[0], own[1]);
          return end(200, env('<LoginResponse xmlns="urn:vim25"><returnval/></LoginResponse>'), { 'set-cookie': 'vmware_soap_session=abc' });
        }
        if (b.includes('<Logout')) return end(200, env('<LogoutResponse xmlns="urn:vim25"/>'));
        if (b.includes('<CreateContainerView')) return end(200, env('<CreateContainerViewResponse xmlns="urn:vim25"><returnval type="ContainerView">session[1]view</returnval></CreateContainerViewResponse>'));
        if (b.includes('<RetrievePropertiesEx') && b.includes('ContainerView')) {
          st.inventory += 1;
          if (opts.hang) return undefined;                                        // 답하지 않는다 — 시한 · 중단 시험
          const xml = inventoryXml(opts);
          if (opts.slowMs > 0) return void setTimeout(() => { if (!res.destroyed) end(200, xml); }, opts.slowMs);
          return end(200, xml);
        }
        return end(500, fault('A general system error occurred', 'SystemError'));   // 부가 조회(구성 · 성능 · 알람)는 실패로 답한다 — 수집은 그대로 끝난다
      }
      st.rest += 1;
      answered = true;
      const J = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/session' && req.method === 'POST') return J('tok');
      if (req.url === '/api/session') { res.writeHead(204); return res.end(); }
      return J([]);
    });
  };
  const srv = tls ? https.createServer({ key: tls.key, cert: tls.cert }, handler) : http.createServer(handler);
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  const port = await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
  const close = () => new Promise((r) => { for (const s of sockets) s.destroy(); srv.close(() => r()); });
  // HTTPS 일 때: swap = 인증서 바꾸기(장비 인증서 교체 · 가로채기 흉내) · drop = 열린 연결 끊기(다음 요청이 새 핸드셰이크를 하게 — keep-alive 연결은 판정을 다시 받지 않는다).
  const swap = (t) => srv.setSecureContext({ key: t.key, cert: t.cert });
  const drop = () => { for (const s of sockets) s.destroy(); };
  return { host: `${tls ? 'https' : 'http'}://127.0.0.1:${port}`, port, st, opts, close, swap, drop };
}
// 요청별 시한(timeoutMs)은 넉넉히(2026-12-19) — 5초였을 때 9개 시험 파일을 함께 굶긴 상태에서 가짜 vCenter(시험 프로세스 안)의 답이 5초를 넘어
//   작업자 안의 요청이 TimeoutError 로 끊겼다(Vcenter '작업자가 멈추면'). 시한을 보는 시험은 따로 정한다(Vcenter '시한' — 120초). 고정 collectWorkerPing1219.
export const vcOf = (fake, id) => ({ id, name: id.toUpperCase(), host: fake.host, username: 'svc', password: `pw-${id}`, timeoutMs: 60_000 });

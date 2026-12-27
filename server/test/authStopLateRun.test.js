/**
 * test/authStopLateRun.test.js — 접속처를 고친 뒤 **늦게** 온 옛 접속처의 거부(util/authGuard.js '접속처를 고치면').
 *
 *   ① 시한(10분)이 지난 뒤 적히는 거부 — NSX 주기는 모든 매니저가 끝난 뒤에 한꺼번에 적는다(느린 매니저 하나가 나머지의 기록을 미룬다). 거부한 적 없는 새 주소는 멈추지 않는다.
 *   ② 시한 안 — 옛 사본을 쥔 일괄 작업(대량 생성 · 기간 사용률)이 VM 마다 같은 옛 주소로 다시 로그인하지 않는다(기록하지 않는 거부라 409 도 정지도 아니어서 끝까지 되풀이됐다).
 *   ③ ④ vCenter 를 차례로 도는 일괄 업그레이드 · 깊은 검색의 게스트 탐침 — 차례가 온 순간의 등록부로 로그인한다(앞 vCenter 의 VM 이 많으면 몇십 분 뒤다).
 *   ⑤ 옛 주소가 거부한 결과를 새 주소의 값으로 캐시하지 않는다. ⑥ ⑦ ⑧ 등록부 파일을 손으로 되돌린 것도 다음 주기에 안다(NSX · vCenter · Horizon · 아이실론).
 *   ⑨ 통하지 않은 연결 시험은 앞서 통한 기억을 지운다(다섯 도구의 실제 시험 함수).
 * 실제 수집 · 실제 로그인 코드를 로컬 가짜 서버로 돌린다. 벽시계만 옮긴다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 가짜 장비가 127.0.0.1 에 있다
const PW = 'Right#12345'; const base = { username: 'admin', password: PW }; const closers = [];
after(async () => { for (const c of closers) await c(); });
const must = (r) => { assert.ok(r && r.ok !== false, JSON.stringify(r)); return r; };
const listen = async (fn) => { const s = http.createServer(fn); await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); closers.push(() => new Promise((r) => { s.close(r); s.closeAllConnections?.(); })); return `http://127.0.0.1:${s.address().port}`; };
const quiet = async (fn) => { const { warn, error } = console; const said = []; console.warn = (m) => said.push(String(m)); console.error = () => {}; try { await fn(); } finally { console.warn = warn; console.error = error; } return said.join('\n'); };

test('① NSX — 느린 매니저 때문에 10분 넘게 미뤄져 적힌 옛 주소의 거부가 새 주소를 멈추지 않는다 · 새 주소의 거부는 멈춘다', async () => {
  const R = await import('../src/nsx/registry.js'); const { nsxStore, nsxAuthGuard: G } = await import('../src/nsx/store.js');
  const hits = { old: 0, fresh: 0, bad: 0 }; let open; const gate = new Promise((r) => { open = r; }); let slowHit; const slowSeen = new Promise((r) => { slowHit = r; }); let oldHit; const oldSeen = new Promise((r) => { oldHit = r; });
  const deny = (res) => { res.writeHead(403, { 'content-type': 'application/json' }); res.end('{}'); };
  const old = await listen((_q, res) => { hits.old += 1; deny(res); oldHit(); }); const bad = await listen((_q, res) => { hits.bad += 1; deny(res); });
  const fresh = await listen((_q, res) => { hits.fresh += 1; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ node_version: '4.1.0', results: [] })); });
  const slow = await listen(async (_q, res) => { slowHit(); await gate; res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ results: [] })); });
  must(R.addManager({ id: 'n-a', name: 'a', host: old, ...base })); must(R.addManager({ id: 'n-s', name: 's', host: slow, timeoutMs: 60_000, ...base }));
  const cur = () => R.loadRegistry().find((m) => m.id === 'n-a'); const real = Date.now;
  const said = await quiet(async () => {
    const run = nsxStore.refresh(); await Promise.all([oldSeen, slowSeen]); must(R.updateManager('n-a', { ...cur(), host: fresh, ...base }));
    try { Date.now = () => real() + 11 * 60_000; open(); await run; } finally { Date.now = real; }
  });
  assert.equal(hits.old, 1, '전제: 옛 주소가 거부했다'); assert.match(said, /고치기 전 접속처의 인증 거부입니다/); assert.doesNotMatch(said, /주기 수집 정지/);
  assert.equal(G.peekAuthStop(cur()), null, '거부한 적 없는 새 주소'); nsxStore.last.clear(); await quiet(() => nsxStore.refresh()); assert.ok(hits.fresh > 0, '다음 주기는 새 주소로 수집한다'); assert.equal(hits.old, 1); assert.equal(nsxStore.cache.get('n-a')?.ok, true);
  must(R.updateManager('n-a', { ...cur(), host: bad, ...base })); nsxStore.last.clear(); assert.match(await quiet(() => nsxStore.refresh()), /주기 수집 정지\(1회\)/); nsxStore.last.clear(); await quiet(() => nsxStore.refresh()); assert.equal(hits.bad, 1, '새 주소의 진짜 거부는 멈춘다'); assert.equal(G.peekAuthStop(cur())?.attempts, 1);
  for (const id of ['n-a', 'n-s']) R.removeManager(id);
});

test('② 옛 사본을 쥔 일괄 작업 — 도는 사이 주소를 고쳤어도 옛 주소의 거부는 한 번뿐이다(대량 생성 · 기간 사용률) · 일시 오류는 예전처럼 다음 VM 이 다시 한다', async () => {
  const VR = await import('../src/vcenter/registry.js'); const { vcAuthGuard: G, isVcAuthError } = await import('../src/vcenter/restClient.js'); const { loadVcenterConfig } = await import('../src/config.js'); const { createProvisioner } = await import('../src/provision/vsphere.js'); const { createVcAuthGate, noteVcAuthFailure } = await import('../src/vcenter/authStopGate.js'); const { VimSoapClient } = await import('../src/vcenter/soapClient.js');
  const ENV = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`;
  let logins = 0; let broken = false; let onLogin = () => {};
  const host = await listen((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      const send = (code, x) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(ENV(x)); };
      if (b.includes('<RetrieveServiceContent')) return send(200, '<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">pc</propertyCollector><sessionManager type="SessionManager">SessionManager</sessionManager><about><version>8.0.2</version></about></returnval></RetrieveServiceContentResponse>');
      if (!b.includes('<Login ')) return send(500, '<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>x</faultstring></soapenv:Fault>');
      logins += 1; onLogin(); if (broken) { res.writeHead(503); return res.end('busy'); }
      return send(500, '<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>Cannot complete login due to an incorrect user name or password.</faultstring><detail><InvalidLoginFault xmlns="urn:vim25" xsi:type="InvalidLogin"></InvalidLoginFault></detail></soapenv:Fault>');
    });
  });
  const row = (h) => ({ id: 'vc-l', name: 'n', host: h, ...base, location: { city: 'x', country: 'KR', lat: 1, lng: 1 } }); const cur = () => loadVcenterConfig().vcenters.find((v) => v.id === 'vc-l'); must(VR.addVcenter(row(host)));
  const back = () => { G._resetForTest(); must(VR.updateVcenter('vc-l', row(host))); logins = 0; let moved = false; onLogin = () => { if (!moved) { moved = true; must(VR.updateVcenter('vc-l', row('https://192.0.2.99'))); } }; };
  const six = [1, 2, 3, 4, 5, 6];
  // 대량 생성 — 한 대씩 차례로(동시 실행은 로그인 하나를 나눠 쓴다)
  back(); const prov = createProvisioner(cur()); const errs = []; for (const n of six) await prov.cloneOne({ id: `vc-l:vm-${n}`, vcenterId: 'vc-l', guestOS: '' }, { name: `x${n}` }).catch((e) => errs.push(e)); await prov.close?.();
  assert.equal(errs.length, 6); assert.ok(errs.every((e) => isVcAuthError(e)), '사유는 거부 그대로 남는다'); assert.equal(logins, 1, '옛 주소로 다시 로그인하지 않는다'); assert.equal(G.peekAuthStop(cur()), null, '새 주소는 멈추지 않았다');
  // 기간 사용률 · 스파크라인 · 유휴 VM 평균이 쓰는 문
  back(); const gate = createVcAuthGate(); const old = cur(); const out = await Promise.all(six.map(() => gate.run(old, async () => { const c = new VimSoapClient(old); await c.login(); })));
  assert.equal(logins, 1); assert.ok(out.every((r, i) => r.error && isVcAuthError(r.error) && r.moved === true && !r.stopped && !!r.skipped === i > 0), JSON.stringify(out)); assert.deepEqual(gate.stopped(), {}, '이 vCenter 를 인증 정지라고 하지 않는다'); assert.equal(G.peekAuthStop(cur()), null);
  // 목록을 읽은 뒤 차례가 오기 전에 고쳤다 — 옛 사본으로 로그인하지 않고, 멈추지 않은 vCenter 를 인증 정지로 싣지도 않는다
  { const late = createVcAuthGate(); logins = 0; const rs = await Promise.all(six.map(() => late.run(old, () => assert.fail('부르지 않는다')))); assert.ok(rs.every((r) => r.moved === true && /고치기 전 접속처/.test(r.error?.message) && !r.stopped && r.skipped === true), JSON.stringify(rs)); assert.deepEqual(late.stopped(), {}); assert.equal(late.isStopped('vc-l'), false); }
  // 시한 뒤의 거부도 이 vCenter 의 정지가 아니다(화면에 인증 정지로 싣지 않는다)
  back(); { const o = cur(); onLogin(); const real = Date.now; let info; try { Date.now = () => real() + 11 * 60_000; info = noteVcAuthFailure(o, Object.assign(new Error('거부'), { authFailed: true })); assert.equal(G.peekAuthStop(o)?.attempts, 1, '옛 주소의 칸에는 적었다'); } finally { Date.now = real; } assert.equal(info, null); assert.equal(G.peekAuthStop(cur()), null); }
  // 일시 오류(503)는 굳히지 않는다
  back(); onLogin = () => {}; broken = true; const p2 = createProvisioner(cur()); for (const n of [1, 2, 3]) await p2.cloneOne({ id: `vc-l:vm-${n}`, vcenterId: 'vc-l', guestOS: '' }, { name: `y${n}` }).catch(() => {}); broken = false; assert.equal(logins, 3);
  must(VR.removeVcenter('vc-l'));
});

test('③ Tools 일괄 업그레이드 — 앞 vCenter 를 도는 사이 주소를 고친 뒤 vCenter 는 고친 주소로 로그인한다 · 그 사이 지운 vCenter 에는 로그인하지 않는다', async () => {
  const VR = await import('../src/vcenter/registry.js'); const { store } = await import('../src/store.js'); const { registerToolsInfo } = await import('../src/routes/api/toolsInfo.js'); const express = (await import('express')).default;
  const ENV = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`; const logins = { a: 0, old: 0, fresh: 0, gone: 0 }; let onUpgrade = () => {};
  const vcenter = (name) => listen((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      const send = (x) => { res.writeHead(200, { 'content-type': 'text/xml', ...(b.includes('<Login ') ? { 'set-cookie': 'vmware_soap_session=x' } : {}) }); res.end(ENV(x)); };
      if (b.includes('<RetrieveServiceContent')) return send('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">pc</propertyCollector><sessionManager type="SessionManager">SessionManager</sessionManager><about><version>8.0.2</version></about></returnval></RetrieveServiceContentResponse>');
      if (b.includes('<Login ')) { logins[name] += 1; return send('<LoginResponse xmlns="urn:vim25"><returnval><key>s</key><userName>u</userName></returnval></LoginResponse>'); }
      if (b.includes('<UpgradeTools_Task')) { onUpgrade(); return send('<UpgradeTools_TaskResponse xmlns="urn:vim25"><returnval type="Task">task-1</returnval></UpgradeTools_TaskResponse>'); }
      return send('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>');
    });
  });
  const [a, old, fresh, gone] = [await vcenter('a'), await vcenter('old'), await vcenter('fresh'), await vcenter('gone')]; const row = (id, host) => ({ id, name: id, host, ...base, location: { city: 'x', country: 'KR', lat: 1, lng: 1 } });
  must(VR.addVcenter(row('vc-1', a))); must(VR.addVcenter(row('vc-2', old))); must(VR.addVcenter(row('vc-3', gone)));
  store.refresh = async () => store.get(); store.snapshot = { ...(store.get() || {}), source: 'live', generatedAt: new Date().toISOString(), vcenters: ['vc-1', 'vc-2', 'vc-3'].map((id) => ({ id, name: id, status: 'connected' })), vms: ['vc-1', 'vc-2', 'vc-3'].map((vcenterId) => ({ id: `${vcenterId}:vm-1`, vcenterId, name: vcenterId, powerState: 'POWERED_ON' })), hosts: [], datastores: [], networks: [] };
  const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.user = { username: 'admin', role: 'admin', scope: null }; next(); }); const api = express.Router(); registerToolsInfo(api); app.use('/api', api); const web = await listen(app);
  onUpgrade = () => { onUpgrade = () => {}; must(VR.updateVcenter('vc-2', row('vc-2', fresh))); must(VR.removeVcenter('vc-3')); };
  const r = await (await fetch(`${web}/api/vms/upgrade-tools`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ ids: ['vc-1:vm-1', 'vc-2:vm-1', 'vc-3:vm-1'] }) })).json();
  assert.deepEqual(logins, { a: 1, old: 0, fresh: 1, gone: 0 }); assert.deepEqual(r.results.map((x) => [x.id, x.ok, x.error || '']), [['vc-1:vm-1', true, ''], ['vc-2:vm-1', true, ''], ['vc-3:vm-1', false, 'vCenter 설정 없음']]);
  for (const id of ['vc-1', 'vc-2']) VR.removeVcenter(id);
});

test('④ 깊은 검색의 게스트 탐침 — 앞 vCenter 를 도는 사이 주소를 고친 vCenter 는 고친 주소로, 지운 · 점검중으로 바꾼 vCenter 에는 로그인하지 않는다', async () => {
  const K = await import('./_fakeVcenter.js'); const VR = await import('../src/vcenter/registry.js'); const { guestProbe } = await import('../src/search/deepSearch.js'); const deny = () => [500, K.fault('Cannot complete login due to an incorrect user name or password.', 'InvalidLogin')]; let onA = () => {};
  const [a, old, fresh, gone, mnt] = await Promise.all(['a', 'old', 'fresh', 'gone', 'mnt'].map((tag) => K.startFakeVcenter({ tag, login: () => { if (tag === 'a') onA(); return deny(); } }))); closers.push(...[a, old, fresh, gone, mnt].map((f) => f.close)); const row = (id, f, o = {}) => ({ id, name: id, host: f.host, ...base, location: { city: 'x', country: 'KR', lat: 1, lng: 1 }, ...o });
  const ids = ['dp-1', 'dp-2', 'dp-3', 'dp-4']; [a, old, gone, mnt].forEach((f, i) => must(VR.addVcenter(row(ids[i], f)))); onA = () => { onA = () => {}; must(VR.updateVcenter('dp-2', row('dp-2', fresh))); must(VR.removeVcenter('dp-3')); must(VR.updateVcenter('dp-4', row('dp-4', mnt, { maintenance: true }))); };
  const r = await guestProbe(ids.map((vcenterId) => ({ id: `${vcenterId}:vm-1`, vcenterId, name: vcenterId, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'linux' })), async () => null, { guestUser: 'g', guestPass: 'g' });
  assert.deepEqual([a, old, fresh, gone, mnt].map((f) => f.st.logins), [1, 0, 1, 0, 0], JSON.stringify(r.errors)); assert.match(r.errors.find((e) => e.vcenterId === 'dp-3')?.error || '', /vCenter 설정 없음/); assert.equal(r.notCollected[0]?.vcenterId, 'dp-4');
  for (const id of ['dp-1', 'dp-2', 'dp-4']) VR.removeVcenter(id);
});

test('⑤ 기간 사용률 — 도는 사이 고친 vCenter 의 옛 주소가 거부한 결과는 캐시하지 않는다(다음 요청이 새 주소로 묻는다)', async () => {
  const K = await import('./_fakeVcenter.js'); const VR = await import('../src/vcenter/registry.js'); const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { store } = await import('../src/store.js'); const { registerToolsCapacity } = await import('../src/routes/api/toolsCapacity.js'); const express = (await import('express')).default; let onOld = () => {};
  const old = await K.startFakeVcenter({ tag: 'old', login: () => { onOld(); return [500, K.fault('Cannot complete login due to an incorrect user name or password.', 'InvalidLogin')]; } }); const fresh = await K.startFakeVcenter({ tag: 'fresh' }); closers.push(old.close, fresh.close); const row = (f) => ({ id: 'us-1', name: 'us-1', host: f.host, ...base, location: { city: 'x', country: 'KR', lat: 1, lng: 1 } });
  must(VR.addVcenter(row(old))); onOld = () => { onOld = () => {}; must(VR.updateVcenter('us-1', row(fresh))); };
  store.refresh = async () => store.get(); store.snapshot = { ...(store.get() || {}), source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id: 'us-1', name: 'us-1', status: 'connected' }], vms: [{ id: 'us-1:vm-1', vcenterId: 'us-1', name: 'v', powerState: 'POWERED_ON' }], hosts: [], datastores: [], networks: [] };
  const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.user = { username: 'admin', role: 'admin', scope: null }; next(); }); const api = express.Router(); registerToolsCapacity(api); app.use('/api', api); const web = await listen(app);
  const ask = async () => (await fetch(`${web}/api/vms/usage`, { method: 'POST', headers: { 'content-type': 'application/json', connection: 'close' }, body: JSON.stringify({ vmIds: ['us-1:vm-1'], days: 7 }) })).json();
  const r1 = await ask(); assert.deepEqual([r1.usage, r1.authStopped], [{ 'us-1:vm-1': null }, {}], '이 vCenter 를 인증 정지라고 하지 않는다'); assert.deepEqual([old.st.logins, fresh.st.logins], [1, 0]); assert.equal(G.peekAuthStop(row(fresh)), null);
  await ask(); assert.deepEqual([old.st.logins, fresh.st.logins], [1, 1], '다음 요청은 새 주소로'); VR.removeVcenter('us-1');
});

test('⑥ NSX — 화면에서 고친 주소를 파일에서 손으로 되돌렸다: 다음 주기에 한 번 확인하고, 거부되면 파일에 남아 다른 매니저를 저장해도 다시 로그인하지 않는다', async () => {
  const fs = await import('node:fs'); const path = await import('node:path'); const R = await import('../src/nsx/registry.js'); const { nsxStore, nsxAuthGuard: G } = await import('../src/nsx/store.js'); const { config } = await import('../src/config.js'); G._resetForTest(); let hits = 0;
  const bad = await listen((_q, res) => { hits += 1; res.writeHead(403, { 'content-type': 'application/json' }); res.end('{}'); }); const good = await listen((_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ node_version: '4.1.0', results: [] })); });
  must(R.addManager({ id: 'n-h', name: 'h', host: bad, ...base })); const F = fs.readdirSync(config.configDir).filter((f) => /nsx/.test(f) && !/stop/.test(f)).map((f) => path.join(config.configDir, f)).find((f) => fs.readFileSync(f, 'utf8').includes('n-h')); const kept = fs.readFileSync(F, 'utf8'); const cycle = () => { nsxStore.last.clear(); return quiet(() => nsxStore.refresh()); };
  must(R.updateManager('n-h', { ...R.loadRegistry()[0], host: good, ...base })); await cycle(); assert.equal(hits, 0); fs.writeFileSync(F, kept); assert.match(await cycle(), /주기 수집 정지\(1회\)/); await cycle(); assert.equal(hits, 1);
  must(R.addManager({ id: 'n-i', name: 'i', host: good, ...base })); await cycle(); assert.equal(hits, 1); assert.ok(JSON.parse(fs.readFileSync(G._fileForTest(), 'utf8'))['n-h']); for (const id of ['n-h', 'n-i']) R.removeManager(id);
});

test('⑥-2 vCenter — 주 수집도 같다(화면에서 고친 주소를 파일에서 손으로 되돌림)', async () => {
  const fs = await import('node:fs'); const path = await import('node:path'); const VR = await import('../src/vcenter/registry.js'); const { store } = await import('../src/store.js'); const { vcAuthGuard: G } = await import('../src/vcenter/restClient.js'); const { config, loadVcenterConfig } = await import('../src/config.js'); G._resetForTest(); let hits = 0; const F = path.join(config.configDir, 'vcenters.json');
  const soap = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`;
  const bad = await listen((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
    if (b.includes('<RetrieveServiceContent')) { res.writeHead(200, { 'content-type': 'text/xml' }); return res.end(soap('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">pc</propertyCollector><sessionManager type="SessionManager">SessionManager</sessionManager><about><version>8.0.2</version></about></returnval></RetrieveServiceContentResponse>')); }
    if (b.includes('<Login ')) hits += 1; res.writeHead(500, { 'content-type': 'text/xml' }); return res.end(soap('<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>x</faultstring><detail><InvalidLoginFault xmlns="urn:vim25" xsi:type="InvalidLogin"></InvalidLoginFault></detail></soapenv:Fault>'));
  }); }); const other = await listen((_q, res) => { res.writeHead(503); res.end('busy'); });
  const row = (id, host) => ({ id, name: id, host, ...base, timeoutMs: 5_000, location: { city: 'x', country: 'KR', lat: 1, lng: 1 } }); delete store.refresh;   // 앞 시험이 얹은 가짜 — 여기서는 실제 주 수집을 돈다
  const cycle = () => { store.vcLast.clear(); return quiet(() => store.refresh()); }; const stops = () => JSON.parse(fs.readFileSync(G._fileForTest(), 'utf8'));
  must(VR.addVcenter(row('vc-h', bad))); const kept = fs.readFileSync(F, 'utf8'); must(VR.updateVcenter('vc-h', row('vc-h', other))); await cycle(); assert.equal(hits, 0); assert.equal(loadVcenterConfig().vcenters[0].host, other);
  fs.writeFileSync(F, kept); await cycle(); assert.equal(hits, 1, '되돌린 주소로 한 번 확인한다'); assert.equal(stops()['vc-h']?.attempts, 1, '이 vCenter 의 기록으로 남았다'); must(VR.addVcenter(row('vc-i', other))); await cycle(); await cycle(); assert.equal(hits, 1); for (const id of ['vc-h', 'vc-i']) must(VR.removeVcenter(id)); store.vcLast.clear();
});

test('⑦ Horizon — 파일에서 손으로 되돌린 주소도 같다', async () => {
  const fs = await import('node:fs'); const path = await import('node:path'); const R = await import('../src/horizon/horizon.js'); const { runHzSessionsNow } = await import('../src/horizon/sessionPoller.js'); const { horizonAuthGuard: G } = await import('../src/horizon/authGuard.js'); const { config } = await import('../src/config.js'); (await import('../src/horizon/sessionSettings.js')).save({ enabled: true }); G._resetForTest(); let hits = 0;
  const bad = await listen((_q, res) => { hits += 1; res.writeHead(401, { 'content-type': 'application/json' }); res.end('{}'); }); const other = await listen((_q, res) => { res.writeHead(503); res.end('busy'); }); const row = (id, host) => ({ id, name: id, host, domain: 'corp', ...base });
  must(R.upsertHorizon(row('hz-h', bad))); const F = fs.readdirSync(config.configDir).filter((f) => /horizon/.test(f) && !/stop/.test(f)).map((f) => path.join(config.configDir, f)).find((f) => fs.readFileSync(f, 'utf8').includes('hz-h')); const kept = fs.readFileSync(F, 'utf8'); const cycle = () => quiet(() => runHzSessionsNow('schedule'));
  must(R.upsertHorizon(row('hz-h', other))); await cycle(); assert.equal(hits, 0); fs.writeFileSync(F, kept); await cycle(); assert.equal(hits, 1, '되돌린 주소로 한 번 확인한다'); assert.ok(JSON.parse(fs.readFileSync(G._fileForTest(), 'utf8'))['hz-h'], '이 서버의 기록으로 남았다');
  must(R.upsertHorizon(row('hz-i', other))); await cycle(); await cycle(); assert.equal(hits, 1); for (const id of ['hz-h', 'hz-i']) R.removeHorizon(id);
});

test('⑧ 아이실론 — 설정 파일에서 손으로 되돌린 주소도 같다(직접 적은 주소 · 등록부의 장비를 고른 대상)', async () => {
  const fs = await import('node:fs'); const path = await import('node:path'); const S = await import('../src/isidu/settings.js'); const { targetsForThisNode } = await import('../src/isidu/poller.js'); const { authGuard: G } = await import('../src/isidu/authGuard.js'); const { isMovedStop } = await import('../src/util/authGuard.js');
  const { saveDevice, listDevices, deleteDevice } = await import('../src/storage/registry.js'); const { config } = await import('../src/config.js'); const { pickAgent, pickDatacenter } = await import('../src/cvp/formChoices.js'); const F = path.join(config.configDir, 'isidu-settings.json');
  const one = saveDevice({ type: 'isilon', name: 'iso-1', host: '192.0.2.31', ...base }); const two = saveDevice({ type: 'isilon', name: 'iso-2', host: '192.0.2.32', ...base }); const ids = [one, two].map((r) => must(r).id ?? r.device.id); const real = Date.now;
  const put = (t) => must(S.saveSettings({ targets: [{ id: 'dir-1', path: '/ifs/data', username: 'svc', port: 22, ...t }] }, { devices: listDevices(), agents: [], dcs: [], pickAgent, pickDatacenter, ssrfBlockReason: () => null })); const cur = async () => { const t = (await targetsForThisNode())[0]; return { id: t.id, username: 'svc', password: 'SHA256:x', host: t.host, port: t.port }; };
  for (const [why, a, b] of [['주소', { host: '192.0.2.21' }, { host: '192.0.2.22' }], ['장비', { deviceId: ids[0] }, { deviceId: ids[1] }], ['포트', { host: '192.0.2.21', port: 22 }, { host: '192.0.2.21', port: 2222 }]]) {
    G._resetForTest(); put(a); const kept = fs.readFileSync(F, 'utf8'); const old = await cur(); put(b); const mid = await cur(); assert.notDeepEqual(mid, old, why); G.markAuthStopped('dir-1', mid, '거부');
    fs.writeFileSync(F, kept); fs.utimesSync(F, new Date(), new Date(real() + 5_000)); const back = await cur(); assert.equal(back.host, old.host, why); assert.equal(G.authStopFor(back), null, `${why} — 거부한 적 없는 접속처다`);
    Date.now = () => real() + 11 * 60_000; try { assert.equal(isMovedStop(G.markAuthStopped('dir-1', back, '거부')), false, why); assert.equal(G.authStopFor(back).attempts, 1); assert.ok(JSON.parse(fs.readFileSync(G._fileForTest(), 'utf8'))['dir-1'], '파일에 남았다'); await cur(); assert.equal(G.authStopFor(back).attempts, 1, '같은 목록'); } finally { Date.now = real; }
  }
  // 실행 노드를 엣지로 옮긴 대상도 등록부에는 있다 — 뺀 것으로 보지 않는다(돌던 수집의 늦은 거부는 이 대상의 기록이다).
  G._resetForTest(); put({ host: '192.0.2.21' }); const mine = await cur(); const two2 = JSON.parse(fs.readFileSync(F, 'utf8')); two2.targets = [{ ...two2.targets[0], agent: 'edge-1' }, { ...two2.targets[0], id: 'dir-2', host: '192.0.2.29' }]; fs.writeFileSync(F, JSON.stringify(two2)); fs.utimesSync(F, new Date(), new Date(real() + 9_000)); assert.equal((await cur()).id, 'dir-2', '전제'); assert.equal(isMovedStop(G.markAuthStopped('dir-1', mine, '거부')), false);
  G._resetForTest(); fs.rmSync(F); for (const id of ids) deleteDevice(id);
});

test('⑨ 통하지 않은 연결 시험은 앞서 통한 기억을 지운다 — 그 사이 틀리게 된 비밀번호를 저장해도 정지를 풀지 않는다', async () => {
  const { releaseMovedStops } = await import('../src/util/authGuard.js'); const net = await import('node:net'); const port = await new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });   // 닫힌 포트
  const d = { id: 't-1', name: 't', host: '127.0.0.1', ...base }; const P = '../src/'; const imp = async (f, k) => (await import(P + f))[k];
  const ssh2 = (await import('node:module')).createRequire(import.meta.url)('ssh2'); const key = (await import('node:crypto')).generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'sec1', format: 'pem' });
  const apc = new ssh2.Server({ hostKeys: [key] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => x.accept()); c.on('ready', () => c.on('session', (ok) => ok().on('exec', (yes) => { const s = yes(); s.write('E101: Command Not Found\napc>'); s.exit(0); s.end(); }))); }); await new Promise((r) => { apc.listen(0, '127.0.0.1', r); }); closers.push(() => new Promise((r) => { apc.close(r); })); const empty = apc.address().port;   // 로그인은 되는데 전력 · 센서를 하나도 읽지 못한다
  const { credOf } = await import('../src/cvp/poller.js'); const held = new Set(); const silent = net.createServer((c) => { held.add(c); c.on('error', () => {}); }); await new Promise((r) => { silent.listen(0, '127.0.0.1', r); }); closers.push(() => new Promise((r) => { for (const c of held) c.destroy(); silent.close(r); })); const mute = silent.address().port;   // 받기만 하고 답하지 않는다
  const T = [['스토리지', 'storage/authGuard.js', 'storageAuthGuard', 'storage/poller.js', 'testDeviceConnection', { ...d, type: 'isilon', collectMethod: 'ssh', sshPort: port }], ['스토리지(시한)', 'storage/authGuard.js', 'storageAuthGuard', 'storage/poller.js', 'testDeviceConnection', { ...d, type: 'isilon', collectMethod: 'ssh', sshPort: mute }, 1_000],
    ['SAN', 'sanswitch/authGuard.js', 'sanAuthGuard', 'sanswitch/poller.js', 'testDeviceConnection', { ...d, type: 'brocade', collectMethod: 'ssh', sshPort: port }], ['PDU', 'pdu/authGuard.js', 'pduAuthGuard', 'pdu/poller.js', 'testDeviceConnection', { ...d, sshPort: port }], ['PDU(읽은 것이 없다)', 'pdu/authGuard.js', 'pduAuthGuard', 'pdu/poller.js', 'testDeviceConnection', { ...d, sshPort: empty }],
    ['CVP', 'cvp/authGuard.js', 'cvpAuthGuard', 'cvp/poller.js', 'testServerConnection', { ...d, authMode: 'password', host: `https://127.0.0.1:${port}` }], ['Horizon', 'horizon/authGuard.js', 'horizonAuthGuard', 'horizon/horizon.js', 'testHorizon', { ...d, domain: 'corp', host: `https://127.0.0.1:${port}` }]];
  for (const [why, gf, gk, pf, pk, dev, timeoutMs = 8_000] of T) {
    const G = await imp(gf, gk); const run = await imp(pf, pk); assert.equal(typeof run, 'function', why); const seen = why === 'CVP' ? credOf(dev) : dev;
    for (const [fail, want] of [[false, null], [true, 1]]) { G._resetForTest(); G.markAuthStopped(seen.id, seen, 'HTTP 401'); G.clearByTest(seen, null); if (fail) await quiet(async () => assert.equal((await run(dev, { timeoutMs })).ok, false, why)); releaseMovedStops(G, [], [seen], () => false); assert.equal(G.authStopFor(seen)?.attempts ?? null, want, `${why} — ${fail ? '통한 뒤 실패' : '통함'}`); }
    G._resetForTest();
  }
});

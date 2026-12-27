// 키볼트 단계 3 — 가져오기의 적용 · 접속 시험 점검에서 나온 결함의 회귀(AP-1~8 · AV-1 · 2 · 3 · 6 · 7 · SEC-3 · SECV-1 · 2 · 5 · W-01 · W-08 · V-01 · V-02). 재는 것은 글자가 아니라 **가짜 장비가 받은 로그인**과 저장소에 남은 값이다.
//   설계 docs/design/key-vault/README.md §12. 같은 계정을 여러 대상에 넣는 행은 한 대에서 확인된 뒤에야 저장한다 — 저장하지 않은 값은 어느 수집기도 보낼 수 없다(폴러마다 ‘한 대 먼저’ 를 끼워 넣지 않는다).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL; const DIR = process.env.CONFIG_DIR; const at = (f) => path.join(DIR, f); fs.writeFileSync(at('runtime.json'), JSON.stringify({ dataSource: 'live' }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const PLAN = await import('../src/keyvault/importPlan.js'); const APPLY = await import('../src/keyvault/importApply.js'); const JOB = await import('../src/keyvault/importTest.js'); const K = await import('../src/keyvault/attemptKey.js'); const TG = await import('../src/keyvault/targets.js');
const A = await import('../src/keyvault/accounts.js'); const V = await import('../src/keyvault/view.js'); const OPS = await import('../src/keyvault/ops.js'); const ID = await import('../src/keyvault/adapters/idrac.js'); let poked = 0; ID._setPokeForTest(() => { poked += 1; });
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const REG = await import('../src/idrac/registry.js'); const POLL = await import('../src/idrac/poller.js'); const CVP = await import('../src/cvp/registry.js'); const SAN = await import('../src/sanswitch/registry.js'); const G = await import('../src/gpu/settings.js'); const SR = await import('../src/idrac/scanRanges.js'); const DB = await import('../src/keyvault/db.js');
const KS = await import('../src/bmusage/onboard/keyStore.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
DC.addDatacenter({ id: 'dca', name: '폴란드' }); DC.addDatacenter({ id: 'dcb', name: '한국' }); DC.setVcenterDatacenter('vcA', 'dca'); DC.setVcenterDatacenter('vcK', 'dcb');
fs.writeFileSync(at('vcenters.json'), JSON.stringify({ vcenters: ['vcA', 'vcK'].map((id) => ({ id, name: `vCenter ${id.slice(2)}`, host: 'http://127.0.0.1:9', username: 'a', password: 'b', enabled: true })) }));
store.snapshot = { ...store.get(), source: 'live', vcenters: ['vcA', 'vcK'].map((id) => ({ id, name: `vCenter ${id.slice(2)}`, status: 'connected' })), vms: [] }; G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true } } });

/** 가짜 SSH 서버 — 루프백 주소마다 한 대. seen = ['주소 계정/비밀번호'] · hook = 답하기 앞에서 한 번 부를 것(로그인하는 사이에 일어나는 일) */
const H = { seen: [], ok: () => true, hook: null }; const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const SHOW = 'switchName:\tSAN_A\nswitchType:\t109.1\nswitchState:\tOnline\nswitchDomain:\t1\nswitchWwn:\t10:00:00:05:1e:aa:bb:cc\n\nIndex Port Address Media Speed State     Proto\n==============================================\n  0   0   010000   id    N16\t  Online      FC  F-Port  50:06:0b:00:00:11:22:33\n';
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { const ip = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', async (x) => { if (x.method !== 'password') return x.reject(['password']); H.seen.push(`${ip} ${x.username}/${x.password}`); const f = H.hook; H.hook = null; if (f) await f(); return H.ok(ip, x.username, x.password) ? x.accept() : x.reject(['password']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go, _no, info) => { const s = go(); s.write(/^switchshow/.test(info.command) ? SHOW : 'ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });
/** 가짜 iDRAC — good 비밀번호만 받는다. pws = 자격을 실어 온 요청의 비밀번호. */
async function fakeIdrac(good) {
  const h = { pws: [] }; const s = http.createServer(async (req, res) => {
    let body = ''; for await (const d of req) body += d; const u = req.url.split('?')[0]; const J = (c, o) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); }; const basic = String(req.headers.authorization || '').replace(/^Basic /, ''); const login = req.method === 'POST' && /Sessions/.test(u);
    const pw = login ? JSON.parse(body || '{}').Password : basic ? Buffer.from(basic, 'base64').toString().split(':').slice(1).join(':') : ''; if (pw) h.pws.push(pw); if (pw !== good() && req.headers['x-auth-token'] !== 'tok') return J(401, { error: { message: 'an invalid username and/or password is entered' } });
    if (login) { res.writeHead(201, { 'content-type': 'application/json', 'X-Auth-Token': 'tok', Location: '/redfish/v1/SessionService/Sessions/1' }); return res.end('{}'); } const C = '/redfish/v1/Chassis'; const S = '/redfish/v1/Systems';
    return u === C ? J(200, { Members: [{ '@odata.id': `${C}/S1` }] }) : u === `${C}/S1/Power` ? J(200, { PowerControl: [{ PowerConsumedWatts: 312 }] }) : u === S ? J(200, { Members: [{ '@odata.id': `${S}/S1` }] }) : u === `${S}/S1` ? J(200, { Manufacturer: 'Dell Inc.', Model: 'R750', SKU: 'SYNTH01', PowerState: 'On' }) : J(404, { error: { message: 'not found' } });
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); test.after(() => { s.closeAllConnections?.(); s.close(); }); h.host = `http://127.0.0.1:${s.address().port}`; return h;
}

const raw = (name) => BM.listBmServersRaw().find((s) => s.name === name); let n = 1;
const mk = (name, over = {}) => { n += 1; const r = BM.saveBmServer({ name, host: `127.0.${3 + Math.floor(n / 250)}.${1 + (n % 250)}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (name, dc = 'dca') => { const s = raw(name); const r = BM.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const uses = (name) => { const a = REFS.resolveOsAuth(raw(name), { feature: 'bm-usage' }); return !a.ok ? a.code : a.password ? `${a.username}/${a.password}` : 'none'; };
const HEAD = 'corp,kind,scope,target,group,auth,username,domain,password,key,token,expires,features,note'; const csv = (...lines) => Buffer.from([HEAD, ...lines].join('\n')); const O = { shared: true, overwrite: true };
/** 미리보기 → 확인이 필요한 행까지 체크 → 적용. */
const apply = async (buf, over = {}) => { const p = await PLAN.planImport({ buf, fileName: 'a.csv', options: O, ack: [] }); assert.equal(p.ok, true, p.reason); return APPLY.applyImport({ buf, fileName: 'a.csv', options: O, ack: p.rows.filter((r) => r.verdict === 'confirm').map((r) => r.line), planSig: p.planSig, by: 'own', ...over }); };
const own = (name, user, pw, o = {}) => `${o.corp || '폴란드'},${o.kind || 'bm-linux'},target,${name},,${o.auth || 'password'},${user},${o.domain || ''},${pw},,,,,`; const all = (user, pw, corp = '한국') => `${corp},bm-linux,all,,,password,${user},,${pw},,,,,`;
const hold = () => A.listHolds()[0]; const can = async () => (await JOB.testable()).testable; const run = async (o = {}) => { const s = await JOB.startTest({ by: 'own', ...o }); assert.equal(s.ok, true, s.reason); return s.finished; };
/** 저장소의 이 쓰기를 실패시키는 동안 fn. */
const sqlFail = async (when, fn) => { const h = DB.openVaultDb(); h.db.run(`CREATE TRIGGER t_no BEFORE ${when} BEGIN SELECT RAISE(ABORT, 'no'); END`); try { return await fn(); } finally { DB.openVaultDb().db.run('DROP TRIGGER t_no'); } };
const quiet = async (fn) => { const w = console.warn; const l = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = w; console.log = l; } };
const reset = () => { for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id); for (const a of A.listAccts()) A.dropAcct(a.id); for (const h of A.listHolds()) A.dropHolds([h.id], { by: 'own' }); APPLY._resetImportForTest(); JOB._setImportTestForTest(null); K._resetAttemptsForTest(); V.invalidate(); H.seen = []; H.ok = () => true; H.hook = null; poked = 0; };

/* ── 한 대 먼저(AP-1 · AP-4 · SECV-2 · V-01) ─────────────────── */

test('P1 iDRAC 9대를 같은 도메인 계정으로 적용 — 한 대에서 확인되기 전에는 저장하지 않는다. 틀린 값이면 주기 수집이 몇 번 돌아도 나가지 않고, 접속 시험도 한 대에서 멈춘다. 맞는 값이면 한 번에 저장하고 나머지를 이어 시험한다', () => quiet(async () => {
  reset(); let good = 'Old#0'; const hs = await Promise.all(Array.from({ length: 9 }, () => fakeIdrac(() => good))); hs.forEach((h, i) => { const r = REG.addServer({ id: `i${i}`, name: `pl-bmc-${i}`, host: h.host, username: 'root', password: 'Old#0', datacenterId: 'dca' }); assert.equal(r.ok, true, r.reason); });
  const sent = (pw) => hs.filter((h) => h.pws.includes(pw)).length; const file = (pw) => csv(...hs.map((_, i) => own(`pl-bmc-${i}`, 'svc_idrac@corp.example', pw, { kind: 'idrac' }))); const who = () => [...new Set(REG.loadRegistryShared().map((s) => `${s.username}/${s.password}`))];
  // AP-4: 마지막 저장(키볼트)이 실패한 적용은 아무것도 남기지 않는다
  const no = await sqlFail('INSERT ON kv_import', () => apply(file('Wrong#1'))); assert.equal(no.ok, false); assert.match(no.reason, /한 건도 넣지 않았습니다\.$/); assert.deepEqual([poked, A.listHolds().length], [0, 0]);
  const r = await apply(file('Wrong#1')); assert.deepEqual([r.ok, r.saved, r.held, r.direct, poked], [true, 0, 9, 0, 0], r.reason || JSON.stringify(r)); assert.deepEqual(who(), ['root/Old#0'], '확인되기 전에는 등록부를 바꾸지 않는다'); assert.deepEqual([A.listHolds().length, hold().scope, hold().n, hold().corpName, hold().kindName, hold().who], [1, 'many', 9, '폴란드', 'iDRAC', 'svc_idrac@corp.example']); assert.equal(A.listImports({ limit: 1 })[0].counts.held, 9);
  assert.ok(!JSON.stringify([r, A.listHolds()]).includes('Wrong#1')); for (let i = 0; i < 3; i += 1) await POLL.pollNow(); assert.deepEqual([sent('Wrong#1'), sent('Old#0')], [0, 9], '주기 수집은 저장된 값만 보낸다');
  assert.deepEqual(await can(), { holds: 9, targets: 0, blocked: 0, blockedNames: [], already: { ok: 0, rejected: 0 } }); const j = await run(); assert.deepEqual([j.total, j.done, j.rejected, j.skipped, sent('Wrong#1')], [9, 9, 1, 8, 1], JSON.stringify(j)); assert.deepEqual(j.results.map((x) => [x.name, x.result, x.n]), [['pl-bmc-0 외 8대', 'rejected', undefined], ['나머지 대상 8대', 'skipped', 8]], '한 줄이 여러 대상을 대신하면 그 수를 싣는다(화면이 줄 수로 세지 않게)'); assert.match(j.results[0].server, /^pl-bmc-\d$/); assert.deepEqual([who(), hold().rejected], [['root/Old#0'], true]);
  assert.equal((await JOB.startTest({ by: 'own' })).code, 'nothing', '거부된 대기는 다시 보내지 않는다'); await POLL.pollNow(); assert.equal(sent('Wrong#1'), 1);
  good = 'Right#2'; const r2 = await apply(file('Right#2')); assert.deepEqual([r2.ok, r2.held, A.listHolds().length], [true, 9, 1], '다시 가져온 것이 앞의 대기를 대신한다'); const k = await run(); assert.deepEqual([k.total, k.done, k.ok, sent('Right#2'), poked], [9, 9, 9, 9, 1], JSON.stringify(k)); assert.deepEqual(who(), ['svc_idrac@corp.example/Right#2']); assert.equal(A.listHolds().length, 0); assert.ok(hs.every((h) => h.pws.filter((x) => x === 'Right#2').length >= 1));
  await POLL.pollNow(); assert.deepEqual([...new Set((await V.importRows()).rows.filter((x) => x.ref.startsWith('idrac:')).map((x) => x.state))], ['ok']); assert.equal((await JOB.startTest({})).code, 'nothing');
}));

test('P2 저장된 값으로 접속 시험해 거부되면 정지로 적는다 — 다음 주기가 같은 값을 또 보내지 않는다. 장비마다 따로인 계정은 다른 장비의 거부에 멈추지 않는다', () => quiet(async () => {
  reset(); for (const s of REG.loadRegistryShared()) REG.removeServer(s.id); let good = 'none'; const hs = await Promise.all(Array.from({ length: 4 }, () => fakeIdrac(() => good))); hs.forEach((h, i) => REG.addServer({ id: `t${i}`, name: `pl-t-${i}`, host: h.host, username: 'root', password: 'Old#0', datacenterId: 'dca' }));
  const r = await apply(csv(...hs.map((_, i) => own(`pl-t-${i}`, 'root', 'Bmc#1', { kind: 'idrac' })))); assert.deepEqual([r.ok, r.saved, r.held], [true, 4, 0], '도메인 표기가 없는 iDRAC 계정은 장비마다 따로다 — 바로 저장한다'); const tries = () => hs.map((h) => (h.pws.includes('Bmc#1') ? 1 : 0)).join(''); const t1 = await TG.testRef({ ref: 'idrac:t1' }); assert.equal(t1.kind, 'auth-rejected'); const one = hs[1].pws.length; assert.equal(tries(), '0100'); await POLL.pollNow(); await POLL.pollNow(); assert.deepEqual([tries(), hs[1].pws.length], ['1111', one], '거부된 장비에는 다시 보내지 않는다');
  good = 'Bmc#1'; assert.equal((await TG.testRef({ ref: 'idrac:t2' })).ok, true); await POLL.pollNow(); assert.equal(hs[1].pws.length, one, '다른 장비에서 통했다고 거부한 장비를 풀지 않는다');
}));

test('P3 SAN 스위치 5대 · CVP 3대에 같은 계정 — 바탕이 달라도 대기는 하나고, 한 대에서 확인되기 전에는 어느 등록부도 바뀌지 않는다. 비밀번호가 저마다 다르면 묶지 않고 바로 저장한다', () => quiet(async () => {
  reset(); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); for (const d of CVP.listServers()) CVP.deleteServer(d.id); const P = await import('../src/sanswitch/poller.js'); const sw = Array.from({ length: 5 }, (_, i) => ({ name: `pl-san-${i}`, host: `127.0.8.${i + 1}` })); const cv = Array.from({ length: 3 }, (_, i) => `pl-cvp-${i}`);
  for (const d of sw) { const r = SAN.saveDevice({ name: d.name, host: d.host, sshPort: PORT, type: 'brocade', collectMethod: 'ssh', username: 'admin', password: 'San#0', agent: '', enabled: true, datacenterId: 'dca' }); assert.ok(r.id, JSON.stringify(r)); } for (const [i, x] of cv.entries()) { const r = CVP.saveServer({ name: x, host: `127.0.0.1:${i + 1}`, authMode: 'password', username: 'admin', password: 'Cvp#0', agent: '', verifyTls: true, enabled: true, datacenterId: 'dca' }); assert.ok(r.id, JSON.stringify(r)); }
  const file = (pw) => csv(...[...sw.map((d) => d.name), ...cv].map((x) => own(x, 'svc_net', typeof pw === 'function' ? pw(x) : pw, { kind: 'network' }))); const got = (pw) => new Set(H.seen.filter((x) => x.endsWith(`svc_net/${pw}`)).map((x) => x.split(' ')[0])).size; const names = () => [...new Set([...SAN.listDevices(), ...CVP.listServers()].map((d) => d.username))].join();
  H.ok = (_i, _u, p) => p === 'San#0' || p === 'Right#2'; const r = await apply(file('Wrong#1')); assert.deepEqual([r.ok, r.saved, r.held, hold().n], [true, 0, 8, 8], r.reason); await P.pollSanSwitchOnce(); assert.deepEqual([got('Wrong#1'), names()], [0, 'admin']); const j = await run(); assert.deepEqual([j.rejected, j.skipped, got('Wrong#1'), names()], [1, 7, 1, 'admin'], JSON.stringify(j)); await P.pollSanSwitchOnce(); assert.equal(got('Wrong#1'), 1);
  assert.equal((await apply(file('Right#2'))).held, 8); const k = await run(); assert.deepEqual([k.total, k.done, k.ok, k.failed, got('Right#2'), names()], [8, 8, 5, 3, 5, 'svc_net'], JSON.stringify(k)); assert.ok(k.results.every((x) => x.kind === 'connect'), JSON.stringify(k.results));
  H.seen = []; H.ok = () => true; const e = await apply(file((x) => `Each#${x}`)); assert.deepEqual([e.ok, e.saved, e.held], [true, 8, 0], '비밀번호가 저마다 다르면 한 계정이 아니다'); await P.pollSanSwitchOnce(); assert.equal(new Set(H.seen.map((x) => x.split(' ')[0])).size, 5);
  for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); for (const d of CVP.listServers()) CVP.deleteServer(d.id);
}));

/** 도메인 계정 하나를 여러 Windows 서버에 — 이름 · 값 · 덧붙일 칸. */
const dom = (xs, pw, tail = ',,,,') => csv(...xs.map((x) => `폴란드,bm-windows,target,${x},,domain,CORP\\svc,,${pw},${tail}`)); const wins = (k, tag) => Array.from({ length: k }, (_, i) => { mk(`${tag}${i}`, { os: 'windows', username: 'Administrator' }); return `${tag}${i}`; }); const now2 = (xs) => xs.map((x) => { const s = raw(x); return s ? `${s.username}/${s.password || '-'}` : '없음'; });

test('M1 기다리는 동안 바뀐 대상은 빼고 저장한다 — 주소를 옮긴 것 · 지운 것 · 그 사이 다른 계정을 넣은 것. 모두 바뀌었으면 저장하지 않고 까닭을 남긴다', async () => {
  reset(); const xs = wins(5, 'mv'); assert.equal((await apply(dom(xs, 'Dom#1'))).held, 5); assert.ok(!('refs' in hold()), '화면에는 수만 준다'); const kept = A.openHold(hold().id).item; assert.deepEqual([kept.password, kept.rows.length, kept.rows.some((r) => 'password' in r.input)], ['Dom#1', 5, false], '비밀번호는 묶음에 한 번만'); const s1 = raw('mv1'); assert.equal(BM.saveBmServer({ ...s1, host: '127.0.9.1' }).ok, true); BM.removeBmServer(raw('mv2').id); const s3 = raw('mv3'); const o = await OPS.saveServerOwn({ serverId: s3.id, expectAddr: addrKey(s3.host, s3.port, s3.username), input: { auth: 'password', username: 'Administrator', password: 'Else#1', ackPassword: true }, verify: false, by: 'x' }); assert.equal(o.ok, true, o.reason);
  const j = await run(); assert.deepEqual([j.total, j.done, j.ok, j.skipped], [5, 5, 2, 3], JSON.stringify(j)); assert.deepEqual(now2(xs), ['CORP\\svc/Dom#1', 'Administrator/-', '없음', 'Administrator/Else#1', 'CORP\\svc/Dom#1']); assert.match(j.results[0].reason, /기다리는 동안 주소나 계정\(허용 기능 포함\)이 바뀌어 넣지 않았습니다/); assert.equal(H.seen.filter((x) => x.endsWith('/Dom#1')).length, 2, '빠진 대상에는 보내지 않는다'); assert.equal(A.listHolds().length, 0);
  reset(); const ys = wins(2, 'mw'); await apply(dom(ys, 'Dom#2')); for (const y of ys) assert.equal(BM.saveBmServer({ ...raw(y), host: `127.0.9.${ys.indexOf(y) + 5}` }).ok, true); const k = await run(); assert.deepEqual([k.held, k.ok, H.seen.length, now2(ys)], [2, 0, 0, ['Administrator/-', 'Administrator/-']], JSON.stringify(k)); assert.match(hold().why, /모두 바뀌었습니다/);
});

test('M2 로그인하는 사이에 다시 가져오면 — 새로 가져온 대상에는 옛 값을 저장하지 않는다. 전부 갈아 끼웠으면 아무것도 저장하지 않고, 나머지만 남았으면 그것만 저장한다', async () => {
  reset(); const xs = wins(4, 're'); await apply(dom(xs, 'Old#1')); H.hook = async () => { assert.equal((await apply(dom(xs.slice(0, 2), 'New#2'))).held, 2); }; const s = await JOB.startTest({ by: 'own' }); const j = await s.finished; assert.deepEqual(now2(xs), ['Administrator/-', 'Administrator/-', 'CORP\\svc/Old#1', 'CORP\\svc/Old#1'], JSON.stringify(j)); assert.deepEqual([A.listHolds().length, hold().n, j.done === j.total], [1, 2, true], JSON.stringify(j)); await run(); assert.deepEqual(now2(xs), ['CORP\\svc/New#2', 'CORP\\svc/New#2', 'CORP\\svc/Old#1', 'CORP\\svc/Old#1']);
  reset(); const ys = wins(3, 'rf'); await apply(dom(ys, 'Old#1')); H.hook = async () => { await apply(dom(ys, 'New#2')); }; const k = await run(); assert.deepEqual([now2(ys), k.skipped, k.done, A.listHolds().map((h) => h.n)], [Array(3).fill('Administrator/-'), 3, 3, [3]], JSON.stringify(k));
});

test('M3 저장과 대기 지우기는 한 덩어리다 — 대기를 지우지 못하거나 뒤의 등록부를 쓰지 못하면 앞에 쓴 것을 되돌리고, 다시 누르면 된다', () => quiet(async () => {
  reset(); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); for (const s of REG.loadRegistryShared()) REG.removeServer(s.id); const h = await fakeIdrac(() => 'Mix#1'); REG.addServer({ id: 'mx', name: 'pl-mx', host: h.host, username: 'root', password: 'Old#0', datacenterId: 'dca' }); const [w] = wins(1, 'mix'); SAN.saveDevice({ name: 'kr-mx', host: '127.0.8.9', sshPort: PORT, type: 'brocade', collectMethod: 'ssh', username: 'admin', password: 'San#0', agent: '', enabled: true, datacenterId: 'dcb' });
  const file = csv(`폴란드,bm-windows,target,${w},,domain,CORP\\svc,,Mix#1,,,,,`, own('pl-mx', 'svc@corp.example', 'Mix#1', { kind: 'idrac' }), own('kr-mx', 'svc@corp.example', 'Mix#1', { corp: '한국', kind: 'network' })); H.ok = (_i, _u, p) => p === 'Mix#1'; const r = await apply(file); assert.deepEqual([r.held, A.listHolds().length, hold().corpName, hold().kindName], [3, 1, '법인 2곳', '구분 3개'], r.reason || JSON.stringify(A.listHolds()));
  const state = () => [raw(w).username, REG.loadRegistryShared()[0].username, SAN.listDevices()[0].username].join(' '); const was = 'Administrator root admin'; assert.equal(state(), was);
  const no = await sqlFail('DELETE ON kv_hold', () => run()); assert.deepEqual([no.ok, no.held, state(), A.listHolds().length, poked], [0, 3, was, 1, 0], JSON.stringify(no)); assert.match(no.results[0].reason, /한 건도 넣지 않았습니다/);
  const rename = fs.renameSync; fs.renameSync = (a, b) => { if (/^sanswitch-devices/.test(path.basename(String(b)))) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return rename(a, b); }; try { const x = await run(); assert.deepEqual([x.held, state(), A.listHolds().length], [3, was, 1], JSON.stringify(x)); } finally { fs.renameSync = rename; }
  const ok = await run(); assert.deepEqual([ok.ok, ok.done, A.listHolds().length, poked], [3, 3, 0, 1], JSON.stringify(ok)); assert.equal(state(), 'CORP\\svc svc@corp.example svc@corp.example'); SAN.deleteDevice(SAN.listDevices()[0].id);
}));

test('M4 앞의 세 대가 꺼져 있어도 풀린다 — 닿지 않은 대상은 뒤로 돌려 다시 누르면 다음 대상에 붙는다. 한 번에 두드리는 것은 세 대까지', async () => {
  reset(); const dead = Array.from({ length: 4 }, (_, i) => { mk(`dd${i}`, { os: 'windows', username: 'Administrator', port: 1 }); return `dd${i}`; }); const live = wins(2, 'dl'); const xs = [...dead, ...live]; await apply(dom(xs, 'Far#1')); let j = await run(); assert.deepEqual([j.held, j.done, H.seen.length, now2(xs).every((x) => x === 'Administrator/-')], [6, 6, 0, true], JSON.stringify(j)); assert.equal(hold().rejected, false);
  j = await run(); assert.deepEqual([j.ok, j.failed, j.total, j.done, now2(xs).every((x) => x === 'CORP\\svc/Far#1')], [2, 4, 6, 6, true], JSON.stringify(j));
  // 구분 전체 계정의 ‘한 대 먼저’ 도 같다
  reset(); for (let i = 0; i < 4; i += 1) { mk(`gd${i}`, { vcenterId: 'vcK', port: 1 }); approve(`gd${i}`, 'dcb'); } mk('gl', { vcenterId: 'vcK' }); approve('gl', 'dcb'); await apply(csv(all('gmon', 'Grp#1'))); j = await run(); assert.deepEqual([j.held, H.seen.length], [1, 0], JSON.stringify(j)); j = await run(); assert.deepEqual([j.ok, uses('gl')], [1, 'gmon/Grp#1'], JSON.stringify(j));
});

test('M5 이 포탈이 직접 붙을 대상이 없으면(엣지가 수집) 기다리게 하지 않고 바로 저장한다 — 확인하지 못했다고 말한다. 붙을 수 있는 대상이 섞여 있으면 그 대상으로 확인하고, 엣지 것은 시험할 수 없다고 말한다', () => quiet(async () => {
  reset(); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); const san = (name, host, agent) => { const r = SAN.saveDevice({ name, host, sshPort: PORT, type: 'brocade', collectMethod: 'ssh', username: 'admin', password: 'San#0', agent, enabled: true, datacenterId: 'dca' }); assert.ok(r.id, JSON.stringify(r)); }; san('es0', '127.0.8.31', 'edge-1'); san('es1', '127.0.8.32', 'edge-1');
  const file = (xs, pw) => csv(...xs.map((x) => own(x, 'svc_net', pw, { kind: 'network' }))); const r = await apply(file(['es0', 'es1'], 'Edge#1')); assert.deepEqual([r.saved, r.direct, r.held, A.listHolds().length, H.seen.length], [0, 2, 0, 0, 0], JSON.stringify(r)); assert.match(r.note, /2건은 엣지가 수집하는 대상이라/); assert.deepEqual([...new Set(SAN.listDevices().map((d) => d.username))], ['svc_net']); assert.equal(A.listImports({ limit: 1 })[0].counts.held, 0);
  san('cs0', '127.0.8.33', ''); const m = await apply(file(['es0', 'es1', 'cs0'], 'Edge#2')); assert.equal(m.held, 3); const j = await run(); assert.deepEqual([j.ok, j.edge, j.done, H.seen], [1, 2, 3, ['127.0.8.33 svc_net/Edge#2']], JSON.stringify(j)); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id);
}));

test('M7 대상 목록을 못 읽는 동안에는 보내지도 저장하지도 않는다 — ‘모두 바뀌었습니다’ 라고 지우게 하지 않는다. 한 대가 통하면 나머지는 함께 시험한다', () => quiet(async () => {
  reset(); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); const xs = Array.from({ length: 6 }, (_, i) => `pr${i}`); xs.forEach((name, i) => SAN.saveDevice({ name, host: `127.0.8.${41 + i}`, sshPort: PORT, type: 'brocade', collectMethod: 'ssh', username: 'admin', password: 'San#0', agent: '', enabled: true, datacenterId: 'dca' })); const file = csv(...xs.map((x) => own(x, 'svc_net', 'Par#1', { kind: 'network' }))); assert.equal((await apply(file)).held, 6);
  const read = fs.readFileSync; fs.readFileSync = (f, ...a) => { if (/sanswitch-devices/.test(path.basename(String(f)))) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return read(f, ...a); }; let r; try { SAN._resetForTest(); V.invalidate(); r = await APPLY.releaseHold(hold().id, { by: 'own' }); } finally { fs.readFileSync = read; SAN._resetForTest(); V.invalidate(); }
  assert.deepEqual([r.ok, r.saved, r.code, H.seen.length, hold().rejected], [false, false, 'unreadable', 0, false], JSON.stringify(r)); assert.match(hold().why, /읽힌 뒤 다시 시험하세요/);
  let now = 0; let peak = 0; JOB._setImportTestForTest({ testRef: async () => { now += 1; peak = Math.max(peak, now); await new Promise((f) => { setTimeout(f, 80); }); now -= 1; return { ok: true }; } }); const j = await run(); assert.deepEqual([j.ok, j.done], [6, 6], JSON.stringify(j)); assert.ok(peak >= 3, `나머지를 한 대씩만 시험했다(${peak})`); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id);
}));

test('M6 도메인 계정은 한 줄이어도 확인 뒤에 저장한다 · 만료일과 메모는 저장할 때 함께 적힌다 · 토큰과 키는 기다리지 않는다', async () => {
  reset(); const [w] = wins(1, 'solo'); const r = await apply(dom([w], 'One#1', ',,2031-02-03,,담당 A')); assert.deepEqual([r.held, hold().n], [1, 1], r.reason); const place = (await V.importRows()).rows.find((x) => x.name === w); assert.ok(!place?.expires, '저장하기 전에는 만료일도 적지 않는다'); const j = await run(); assert.deepEqual([j.ok, j.total, j.results], [1, 1, []], JSON.stringify(j)); const x = (await V.importRows()).rows.find((y) => y.name === w); assert.deepEqual([now2([w])[0], x.state], ['CORP\\svc/One#1', 'ok']); assert.equal(A.metaOf(x.place || `t:${x.ref}`, '')?.note, '담당 A');
  CVP.saveServer({ name: 'tk0', host: '10.93.1.1', authMode: 'token', token: 'a', agent: '', enabled: false, datacenterId: 'dca' }); CVP.saveServer({ name: 'tk1', host: '10.93.1.2', authMode: 'token', token: 'a', agent: '', enabled: false, datacenterId: 'dca' }); const t = await apply(csv('폴란드,network,target,tk0,,token,,,,,same-token,,,', '폴란드,network,target,tk1,,token,,,,,same-token,,,')); assert.deepEqual([t.saved, t.held], [2, 0], t.reason); for (const d of CVP.listServers()) CVP.deleteServer(d.id);
});

/* ── 계정 열쇠와 차단기(AP-2 · AV-2 · SEC-3 · SECV-1 · W-01) ──── */

test('K1 열쇠 — 표기가 달라도 같은 도메인 계정은 하나 · 이름만 적은 계정은 비밀번호까지 · ‘.\\이름’ 은 그 서버의 계정 · 토큰은 세지 않는다. 비밀번호의 흔적이 원문으로 남지 않는다', () => {
  const k = (username, password = 'P#1', o = {}) => K.attemptKey({ auth: 'password', username, password, ...o }); const D = 'd:svc'; for (const [u, o] of [['CORP\\svc'], ['svc@corp.example'], ['corp/svc'], ['SVC@corp'], ['svc', { auth: 'domain' }], ['svc', { domain: 'CORP' }]]) assert.equal(k(u, 'P#1', o).key, D, u); assert.equal(k('CORP\\svc', 'P#2').key, D, '비밀번호가 달라도 잠기는 계정은 하나다');
  assert.equal(k('root').key, k('ROOT').key); assert.notEqual(k('root').key, k('root', 'P#2').key); assert.equal(k('.\\Administrator').key, k('administrator').key); assert.equal(k('.\\Administrator').domain, false); assert.equal(K.attemptKey({ auth: 'token', token: 'x' }), null); assert.equal(K.attemptKey({ auth: 'ssh-key', username: 'mon', keyRef: 'k1' }).key, 'k:mon:k1');
  assert.ok(!JSON.stringify(k('root', 'Secret#77')).includes('Secret#77')); assert.ok(!JSON.stringify(k('root', 'Secret#77')).includes(crypto.createHash('sha256').update('Secret#77').digest('base64url').slice(0, 10)));
});

test('K1b 차단기 — 새 비밀번호가 온 뒤에 도착한 옛 값의 거부는 새 값의 거부로 세지 않고, 옛 값은 다시 보내지 않는다. 같은 값을 다시 가져온 것이면 그대로 센다. 거부 뒤의 성공만 푼다', () => {
  K._resetAttemptsForTest(); const a = K.attemptKey({ auth: 'domain', username: 'x', password: 'A' }); const b = K.attemptKey({ auth: 'domain', username: 'x', password: 'B' }); K.noteMiss(a, { since: 100 }); K.noteMiss(a, { since: 100 }); K.noteFresh([b], { now: 200 }); for (let i = 0; i < 3; i += 1) K.noteMiss(a, { since: 100 }); assert.deepEqual([K.blockOf(b), K.blockOf(a)], ['', 'dead']);
  K.noteFresh([b], { now: 300 }); K.noteMiss(b, { since: 200 }); assert.equal(K.blockOf(b), '', '같은 값을 다시 가져오는 사이의 거부 하나로 막지 않는다'); K.noteMiss(b, { since: 300 }); assert.equal(K.noteMiss(b, { since: 300, now: 900 }), true); assert.equal(K.blockOf(b), 'tripped');
  K.notePass(b, { now: 899 }); assert.equal(K.blockOf(b), 'tripped', '거부보다 앞의 성공은 증거가 아니다'); K.notePass(b, { now: Date.now() + 1 }); assert.equal(K.blockOf(b), ''); K._resetAttemptsForTest();
});

/** 가짜 접속 시험 — ok(대상 이름) 이 참이면 통한다. */
const fakeRun = (ok, ms = 4) => { const log = { sent: [], now: 0, peak: 0 }; JOB._setImportTestForTest({ testRef: async ({ ref }) => { const x = APPLY.lastImport().targets.find((y) => y.ref === ref); log.sent.push(x.name); log.now += 1; log.peak = Math.max(log.peak, log.now); await new Promise((f) => { setTimeout(f, ms); }); log.now -= 1; return ok(x) ? { ok: true, server: x.name } : { ok: false, kind: 'auth-rejected', reason: '거부' }; } }); return log; };

test('K2 도메인 계정 — 표기가 섞여 있어도 한 묶음이고 한 대에서 거부되면 멈춘다. 같은 틀린 값을 몇 번 다시 올려도 모두 합쳐 세 번까지. 새 비밀번호가 오면 그 대상에만 보낸다', async () => {
  reset(); const names = Array.from({ length: 10 }, (_, i) => `w${i}`); for (const x of names) mk(x, { os: 'windows', username: 'Administrator' }); const file = (pw, xs = names) => csv(...xs.map((x, i) => (i % 2 ? own(x, 'svc@corp.example', pw, { kind: 'bm-windows', auth: 'domain' }) : own(x, 'CORP\\svc', pw, { kind: 'bm-windows', auth: 'domain' })))); const sent = (pw) => H.seen.filter((x) => x.endsWith(`/${pw}`)).length;
  H.ok = (_i, _u, p) => p !== 'Bad#1'; let r = await apply(file('Bad#1')); assert.deepEqual([r.saved, r.held, A.listHolds().length], [0, 10, 1], r.reason); let j = await run(); assert.deepEqual([sent('Bad#1'), j.rejected, j.skipped], [1, 1, 9], JSON.stringify(j)); assert.equal((await JOB.startTest({})).code, 'nothing');
  for (let i = 0; i < 4; i += 1) { assert.equal((await apply(file('Bad#1'))).held, 10); const s = await JOB.startTest({ by: 'own' }); if (s.ok) await s.finished; } assert.equal(sent('Bad#1'), 3, '같은 틀린 값을 다시 올릴 때마다 처음부터 세지 않는다'); assert.deepEqual([(await can()).holds, (await can()).blocked], [0, 10]); assert.ok(names.every((x) => raw(x).username === 'Administrator'), '한 번도 저장하지 않았다');
  r = await apply(file('Good#2', names.slice(0, 2))); assert.deepEqual([r.held, A.listHolds().map((h) => h.n).sort((a, b) => a - b)], [2, [2, 8]], '다시 가져온 두 대만 앞의 대기에서 빠진다'); j = await run(); assert.deepEqual([j.ok, sent('Good#2'), sent('Bad#1'), A.listHolds().map((h) => h.n)], [2, 2, 3, [8]], JSON.stringify(j)); assert.deepEqual(names.map((x) => (raw(x).password === 'Good#2' ? 1 : 0)).join(''), '1100000000');
});

test('K3 도메인 표기가 없는 같은 계정(중앙 인증) — 하나씩 보내 정확히 세 번에서 멈춘다. 한 번 통하면 함께 보낸다', async () => {
  reset(); const names = Array.from({ length: 9 }, (_, i) => `c${i}`); for (const x of names) mk(x); let log = fakeRun(() => false); await apply(csv(...names.map((x) => own(x, 'svc_san', 'Same#1')))); const j = await run(); assert.deepEqual([log.sent.length, log.peak, j.rejected, j.skipped], [3, 1, 3, 6], '함께 보내면 멈추기 전에 이미 나간 것까지 거부된다'); assert.equal((await JOB.startTest({})).code, 'nothing');
  log = fakeRun(() => true, 40); await apply(csv(...names.map((x) => own(x, 'svc_san', 'Same#2')))); const k = await run(); assert.deepEqual([k.ok, log.sent.length], [9, 9]); assert.ok(log.peak > 1 && log.peak <= JOB.PARALLEL, `통한 뒤에는 함께 — ${log.peak}`);
});

test('K4 이름만 같은 서버 계정(비밀번호가 저마다 다름) — 세 번 거부되면 그 작업에서는 멈추고, 다시 누르면 이어 간다', async () => {
  reset(); const names = Array.from({ length: 12 }, (_, i) => `r${i}`); for (const x of names) mk(x); const log = fakeRun((x) => Number(x.name.slice(1)) > 7); await apply(csv(...names.map((x, i) => own(x, 'root', `Root#${i}`)))); const j = await run(); assert.ok(j.rejected >= 3 && j.rejected <= 2 + JOB.PARALLEL, JSON.stringify(j)); assert.equal(j.skipped, 12 - j.rejected); assert.deepEqual([(await can()).targets, (await can()).blocked], [12 - j.rejected, 0]);
  for (let i = 0; i < 4 && (await can()).targets; i += 1) await run(); assert.equal(new Set(log.sent).size, log.sent.length, '한 대상에 두 번 보내지 않는다'); assert.equal(log.sent.length, 12);
});

test('K5 멈춘 뒤 한 대가 통하면(계정 화면의 접속 시험) 남은 대상을 다시 보낼 수 있다 — 거부보다 뒤의 성공만', async () => {
  reset(); const names = Array.from({ length: 6 }, (_, i) => `f${i}`); for (const x of names) mk(x); await apply(csv(...names.map((x) => own(x, 'svc_ssh', 'Lock#1')))); H.ok = () => false; const one = (x) => TG.testRef({ ref: `bm:${raw(x).id}` }); for (const x of names.slice(0, 3)) assert.equal((await one(x)).kind, 'auth-rejected');
  assert.deepEqual(await can(), { holds: 0, targets: 0, blocked: 3, blockedNames: ['svc_ssh'], already: { ok: 0, rejected: 3 } }, '다른 화면에서 거부된 것도 센다'); H.ok = () => true; K._resetAttemptsForTest(); for (const x of APPLY.lastImport().targets) x.counted = false; await new Promise((r) => { setTimeout(r, 5); }); assert.equal((await one('f3')).ok, true); await new Promise((r) => { setTimeout(r, 10); }); assert.deepEqual(await can(), { holds: 0, targets: 2, blocked: 0, blockedNames: [], already: { ok: 1, rejected: 3 } }); assert.equal((await run()).ok, 2);
});

/* ── 목록(W-08 · AP-3④) ─────────────────────────────────────── */

test('L1 이어서 가져와도 앞의 대상이 시험 목록에 남는다 · 누가 계정을 바꾼 대상은 빠진다', async () => {
  reset(); for (const x of ['a1', 'a2', 'b1']) mk(x); await apply(csv(own('a1', 'u1', 'L#1'), own('a2', 'u2', 'L#2'))); await apply(csv(own('b1', 'u3', 'L#3'))); assert.equal((await can()).targets, 3);
  const s = raw('a2'); const x = await TG.saveTargetAccount({ ref: `bm:${s.id}`, expectAddr: addrKey(s.host, s.port, s.username), input: { auth: 'password', username: 'u2', password: 'Else#1' }, verify: false, by: 'own' }); assert.equal(x.ok, true, x.reason); V.invalidate(); assert.equal((await can()).targets, 2, '가져온 값이 아니다');
});

test('L2 시험하는 사이 같은 대상을 새로 가져오면 — 옛 값의 결과로 새 값을 목록에서 빼지 않는다', async () => {
  reset(); mk('z1'); await apply(csv(own('z1', 'zmon', 'Old#1'))); H.ok = (_i, _u, p) => p === 'New#2'; H.hook = async () => { assert.equal((await apply(csv(own('z1', 'zmon', 'New#2')))).ok, true); }; const j = await run(); assert.equal(j.rejected, 1); assert.deepEqual([(await can()).targets, uses('z1')], [1, 'zmon/New#2'], '새 값은 아직 해 보지 않은 것이다'); const k = await run(); assert.equal(k.ok, 1, JSON.stringify(k)); assert.equal((await can()).targets, 0);
});

/* ── 대기(AP-3 · AP-5 · AP-6 · AV-3 · AV-6 · SECV-5) ─────────── */

test('H1 로그인하는 사이 같은 자리를 새로 가져오면 — 옛 값은 저장되지 않고, 옛 거부가 새 대기에 찍히지 않는다. 새 대기는 새 id 다', async () => {
  reset(); mk('k1', { vcenterId: 'vcK' }); approve('k1', 'dcb'); for (const okOld of [true, false]) {
    assert.equal((await apply(csv(all('hmon', 'Old#1')))).held, 1); const id = hold().id; H.ok = (_i, _u, p) => okOld || p !== 'Old#1'; H.hook = async () => { assert.equal((await apply(csv(all('hmon', 'New#2')))).held, 1); }; const j = await run(); assert.deepEqual([j.ok, j.rejected, j.skipped, j.results[0]?.kind], [0, 0, 1, 'hold-gone'], JSON.stringify(j));
    assert.equal(A.acctFor('dcb', 'bm-linux'), null, '옛 값이 저장됐다'); assert.equal(A.listHolds().length, 1); assert.notEqual(hold().id, id); assert.deepEqual([hold().rejected, hold().why, A.openHold(hold().id).item.input.password], [false, '', 'New#2']); A.dropHolds([hold().id], { by: 'own' });
  }
});

test('H2 로그인하는 사이 대기를 지우면 저장도 승인도 하지 않는다 — 저장 함수 네 곳과 승인이 모두 쓰기 바로 앞에서 본다', async () => {
  reset(); mk('k1', { vcenterId: 'vcK' }); mk('k2', { vcenterId: 'vcK' }); approve('k1', 'dcb'); await apply(csv(all('hmon', 'Del#1'))); H.hook = async () => { assert.equal(A.dropHolds([hold().id], { by: 'own' }).ok, true); }; let j = await run(); assert.deepEqual([j.skipped, j.ok, A.acctFor('dcb', 'bm-linux'), uses('k2')], [1, 0, null, 'none'], JSON.stringify(j)); assert.match(j.results[0].reason, /지웠거나 새로 가져왔습니다 — 저장하지 않았습니다/);
  // 저장은 됐고 승인을 확인하는 사이에 지웠다 — 승인하지 않고 그렇게 말한다
  await apply(csv(all('hmon', 'Del#2'))); let c = 0; H.ok = () => true; const drop = async () => { c += 1; if (c === 1) { H.hook = drop; return; } assert.equal(A.dropHolds([hold().id], { by: 'own' }).ok, true); }; H.hook = drop; j = await run(); assert.equal(c, 2); assert.deepEqual([uses('k1'), uses('k2'), A.listHolds().length], ['hmon/Del#2', 'none', 0]); assert.match(j.results[0].reason, /계정은 저장돼 있고 남은 서버는 승인하지 않았습니다/);
  const gone = { still: () => ({ ok: false, code: 'moved', status: 409, reason: '대기가 없어졌습니다' }) }; const cred = { auth: 'password', username: 'g1', password: 'Grp#1' }; const rid = SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }).id; const gid = (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0].groupId;
  for (const [kind, groupId] of [['bm-linux', 'vcA'], ['vm-linux', 'vcA|linux'], ['idrac', gid]]) { const acct = (await V.buildScope({ corp: 'dca', kind })).accounts.find((a) => a.level === 'group' && a.groupId === groupId)?.acct || ''; const r = await TG.saveGroupAccount({ corp: 'dca', kind, groupId, acct, input: cred, by: 'own', ...gone }); assert.deepEqual([r.ok, r.code], [false, 'moved'], `${kind}: ${r.reason}`); assert.equal(TG.groupHolds({ corp: 'dca', kind, groupId, input: cred }), null, kind); }
  assert.equal(SR.getScanRangeRaw?.(rid)?.password ?? 'Rng#0', 'Rng#0'); assert.equal((await OPS.saveKindAccount({ input: { corp: 'dca', kind: 'bm-linux', ...cred }, by: 'own', ...gone })).code, 'moved');
});

test('H2b 가져오기가 넣은 자리는 회차가 새것이 된다 — 가져오기 전에 열어 둔 화면이 그 값을 덮지 못한다(같은 값을 다시 가져와도 · 갱신 시각이 없는 저장소도). 묶음을 기다리는 사이 다른 사람이 그 묶음을 바꾸면 덮지 않는다', async () => {
  reset(); const id = mk('r1'); const ref = `bm:${id}`; assert.equal((await TG.saveTargetAccount({ ref, expectAddr: (await V.buildTarget(ref)).expectAddr, input: { auth: 'password', username: 'rmon', password: 'Same#1' }, verify: false, by: 'own' })).ok, true);
  for (const pw of ['Same#1', 'Next#2']) {
    const old = await V.buildTarget(ref); const r = await apply(csv(own('r1', 'rmon', pw)), { overwrite: true }); assert.equal(r.saved, 1, JSON.stringify(r)); const now = await V.buildTarget(ref); assert.notEqual(now.rev, old.rev, pw);
    const late = await TG.saveTargetAccount({ ref, rev: old.rev, expectAddr: now.expectAddr, input: { auth: 'password', username: 'rmon', password: 'Mine#3' }, verify: false, by: 'own' }); assert.deepEqual([late.ok, late.code, uses('r1')], [false, 'moved', `rmon/${pw}`]);
  }
  const cred = (password) => ({ corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: '', input: { auth: 'password', username: 'gmon', password }, by: 'own' });
  for (const [kind, groupId] of [['bm-linux', 'vcA'], ['vm-linux', 'vcA|linux']]) {
    const g = { ...cred('Grp#1'), kind, groupId }; const r1 = await TG.saveGroupAccount({ ...g, still: () => null }); assert.equal(r1.ok, true, r1.reason); const seat = (await V.buildScope({ corp: 'dca', kind })).accounts.find((a) => a.level === 'group' && a.groupId === groupId);
    const r2 = await TG.saveGroupAccount({ ...g, acct: seat.acct, input: { ...g.input, password: 'Grp#2' }, still: () => { assert.equal(A.putMetas([{ place: A.groupPlace(kind.split('-')[0], 'dca', kind, groupId), note: '그 사이' }], { by: 'x' }).ok, true); return null; } }); assert.deepEqual([r2.ok, r2.code], [false, 'moved'], `${kind}: 접속 시험이 묻는 것과 자리의 회차를 둘 다 본다`);
    assert.ok(TG.groupHolds({ corp: 'dca', kind, groupId, input: g.input })); assert.equal((await TG.removeGroupAccount({ corp: 'dca', kind, groupId, acct: seat.acct, confirmLosing: true, by: 'own' })).ok, true);
  }
});

test('H2c 법인 단계에만 걸린 묶음 계정 — 가져온 만료일 · 메모가 그 줄에 붙고, 메모 칸을 비우면 있던 메모가 남는다(단계마다 자리가 다르다)', () => quiet(async () => {
  reset(); mk('c1', { vcenterId: 'vcA' }); approve('c1'); const STATE = await import('../src/sshaccess/state.js'); const acc = KS.saveAccount({ name: 'corp-only', kind: 'os', corp: '', os: 'linux', username: 'cmon', password: 'Corp#1' }, { by: 'x' }).account.id; assert.equal(STATE.setAssign('vcA', 'all', { account: acc }).ok, true);
  const row = async () => (await V.buildScope({ corp: 'dca', kind: 'bm-linux' })).accounts.filter((a) => a.level === 'group'); assert.deepEqual((await row()).map((a) => a.os), ['']); const day = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 + 60 * 86_400_000).toISOString().slice(0, 10);
  for (const [pw, expires, note, want] of [['Corp#2', day, '가져온 메모', '가져온 메모'], ['Corp#3', '', '', '가져온 메모']]) {
    const r = await apply(csv(`폴란드,bm-linux,group,,vCenter A,password,cmon,,${pw},,,${expires},,${note}`)); assert.equal(r.held, 1, JSON.stringify(r)); const j = await run(); assert.deepEqual([j.ok, uses('c1')], [1, `cmon/${pw}`], JSON.stringify(j.results));
    const rows = await row(); assert.deepEqual(rows.map((a) => [a.os, a.note || '', !!a.expires]), [['', want, !!expires]], pw);
  }
  STATE.setAssign('vcA', 'all', null); assert.equal(A.putMetas([{ place: A.groupPlace('bm', 'dca', 'bm-linux', 'vcA', '') }], { by: 'x' }).ok, true);
}));

test('H3 저장은 됐는데 대기를 못 고치면 — 저장됐다고 말하고, 다시 누르면 이어서 끝낸다', () => quiet(async () => {
  reset(); mk('k1', { vcenterId: 'vcK' }); approve('k1', 'dcb'); mk('k2', { vcenterId: 'vcK' }); await apply(csv(all('fmon', 'Fix#1'))); let j = await sqlFail('UPDATE ON kv_hold', () => run()); assert.deepEqual([j.held, j.results[0].kind], [1, 'hold-approve'], JSON.stringify(j));   // 승인을 시작하지 못한 것은 ‘대기 정리만 남은 것’(hold-write)과 다르다 — 그 서버는 아직 접속하지 않는다
  assert.match(j.results[0].reason, /^계정은 저장했습니다 — 대기를 고쳐 적지 못해 서버 1대의 승인은 하지 않았습니다/); assert.deepEqual([uses('k1'), uses('k2')], ['fmon/Fix#1', 'none']);
  j = await sqlFail('DELETE ON kv_hold', () => run()); assert.match(j.results[0].reason, /계정은 저장했습니다\(서버 1대 승인\) — 대기 정리만 못 했습니다/, JSON.stringify(j.results)); assert.equal(uses('k2'), 'fmon/Fix#1'); assert.ok(!JSON.stringify(j).includes('Fix#1')); const seen = H.seen.length; j = await run(); assert.deepEqual([j.ok, A.listHolds().length, H.seen.length], [1, 0, seen], '이미 확인한 것이라 다시 로그인하지 않는다');
  // 지우기만 실패한 뒤 저장 단계부터 다시 들어와도 ‘바뀌었습니다’ 로 막히지 않는다
  reset(); mk('m1', { vcenterId: 'vcK' }); approve('m1', 'dcb'); await apply(csv(all('fmon', 'Fix#2'))); j = await sqlFail('DELETE ON kv_hold', () => run()); assert.match(j.results[0].reason, /대기 정리만 못 했습니다/); j = await run(); assert.deepEqual([j.ok, A.listHolds().length], [1, 0], JSON.stringify(j));
}));

test('H4 승인을 기다리는 서버만 있는 구분 — 한 대에 붙어 보기 전에는 저장하지 않고, 거부되면 남지 않아 고친 파일을 바로 올릴 수 있다. 주소를 바꾼 · 뒤에 등록한 서버에는 보내지 않는다', async () => {
  reset(); mk('p1', { vcenterId: 'vcK' }); mk('p2', { vcenterId: 'vcK' }); const r = await apply(csv(all('pmon', 'Bad#1'))); assert.deepEqual([r.held, r.direct, r.waitingApprove, A.acctFor('dcb', 'bm-linux')], [1, 0, 0, null]); H.ok = (_i, _u, p) => p === 'Good#2'; let j = await run(); assert.deepEqual([j.rejected, H.seen.length, A.acctFor('dcb', 'bm-linux')], [1, 1, null], '거부된 계정이 저장됐다'); assert.equal(hold().rejected, true);
  A.dropHolds([hold().id], { by: 'own' }); assert.equal((await apply(csv(all('pmon', 'Good#2')))).held, 1); const s = raw('p1'); assert.equal(BM.saveBmServer({ ...s, id: s.id, host: '127.0.9.9', mounts: ['/'] }).ok, true); mk('p3', { vcenterId: 'vcK' }); H.seen = []; j = await run(); assert.equal(j.ok, 1, JSON.stringify(j)); assert.ok(H.seen.every((x) => x.startsWith(`${raw('p2').host} `)), H.seen.join()); assert.deepEqual([uses('p1'), uses('p2'), uses('p3')], ['none', 'pmon/Good#2', 'none']);
  // 쓰고 있는 계정과 같은 값을 다시 올려도 ‘이미 저장한 것’ 으로 건너뛰지 않는다 — 한 대에 붙어 본다
  assert.equal((await apply(csv(all('pmon', 'Good#2')))).held, 1); H.seen = []; j = await run(); assert.deepEqual([j.unverified, j.ok], [0, 1], JSON.stringify(j)); assert.ok(H.seen.length >= 1);
});

const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
test('H5 로그인하지 않고 끝난 것은 확인됨이 아니다 — 걸릴 서버가 없어졌으면 저장하고 ‘확인하지 못함’ 으로 센다. 승인만 남은 계정은 적용 응답과 상태가 따로 말한다', async () => {
  reset(); mk('q1', { vcenterId: 'vcK' }); await apply(csv(all('qmon', 'Q#1'))); BM.removeBmServer(raw('q1').id); let j = await run(); assert.deepEqual([j.ok, j.unverified, H.seen.length, A.acctFor('dcb', 'bm-linux')?.username], [0, 1, 0, 'qmon'], JSON.stringify(j)); assert.match(j.results[0].reason, /붙어 볼 대상이 없어.+확인하지 못했습니다/);
  // 값이 그대로인 계정(같은 키)을 다시 올리면 저장은 바로 되고 승인만 남는다
  reset(); const key = KS.addKey({ name: 'kr-key', privateKey: pem() }, { by: 'own' }); assert.equal(key.ok, true, key.reason); const line = csv('한국,bm-linux,all,,,ssh-key,qmon,,,kr-key,,,,'); assert.deepEqual([(await apply(line)).direct, A.listHolds().length], [1, 0], '걸릴 서버가 하나도 없으면 바로 저장한다'); mk('q2', { vcenterId: 'vcK' });
  const w = await apply(line); assert.deepEqual([w.direct, w.held, w.waitingApprove, hold().saved], [1, 0, 1, true], JSON.stringify(w));
  const w2 = await sqlFail('UPDATE OF sealed ON kv_hold', () => apply(line)); assert.deepEqual([w2.direct, w2.held, w2.waitingApprove], [1, 0, 1], '대기를 고쳐 적지 못해도 승인이 남은 것은 말한다'); A.dropHolds([hold().id], { by: 'own' }); assert.equal((await apply(line)).waitingApprove, 1); assert.deepEqual(A.listImports({ limit: 2 }).map((x) => x.counts.held), [0, 0], '이력의 대기 수는 바로 저장한 것을 뺀 실제 대기 수'); const t = await JOB.testable(); assert.deepEqual([t.testable.holds, t.uses.get(hold().id)], [1, { using: 0, left: 1 }]);
  BM.removeBmServer(raw('q2').id); j = await run(); assert.deepEqual([j.ok, j.unverified, A.listHolds().length, H.seen.length], [0, 1, 0, 0]); assert.match(j.results[0].reason, /승인할 서버가 없습니다/);
});

test('H6 거부를 저장소에 못 적어도 다시 보내지 않는다', () => quiet(async () => {
  reset(); mk('x1', { vcenterId: 'vcK' }); approve('x1', 'dcb'); await apply(csv(all('xmon', 'X#1'))); H.ok = () => false; const j = await sqlFail('UPDATE ON kv_hold', () => run()); assert.deepEqual([j.rejected, H.seen.length, hold().rejected], [1, 1, false]); assert.equal((await can()).holds, 0); assert.equal((await JOB.startTest({})).code, 'nothing'); assert.equal((await APPLY.releaseHold(hold().id, { by: 'own' })).code, 'rejected'); assert.equal(H.seen.length, 1);
}));

test('H7 묶음 계정도 같다 — 승인을 기다리는 서버만 있으면 한 대에 붙어 본 뒤에 저장하고, 거부되면 묶음에 걸리지 않는다', async () => {
  reset(); mk('g1'); mk('g2'); const line = (pw) => csv(`폴란드,bm-linux,group,,vCenter A,password,gmon,,${pw},,,,,`); const acct = async () => (await V.buildScope({ corp: 'dca', kind: 'bm-linux' })).accounts.find((a) => a.level === 'group')?.who || ''; const r = await apply(line('Bad#1')); assert.deepEqual([r.held, r.direct, await acct()], [1, 0, ''], r.reason || JSON.stringify(r)); H.ok = (_i, _u, p) => p === 'Good#2'; let j = await run(); assert.deepEqual([j.rejected, H.seen.length, await acct()], [1, 1, ''], JSON.stringify(j)); A.dropHolds([hold().id], { by: 'own' });
  assert.equal((await apply(line('Good#2'))).held, 1); j = await run(); assert.deepEqual([j.ok, await acct(), uses('g1'), uses('g2')], [1, 'gmon', 'gmon/Good#2', 'gmon/Good#2'], JSON.stringify(j)); for (const g of KS.listAccountsRaw().filter((x) => x.kind === 'os')) await TG.removeGroupAccount({ corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: g.id, confirmLosing: true, by: 'own' });
});

test('H8 거부는 어디에 적혔든 그 계정의 거부로 센다 — 다시 시작한 뒤 저장소에 남아 있던 거부된 대기 · 로그인하는 사이 갈아 끼운 대기의 거부', async () => {
  reset(); mk('v1', { os: 'windows', username: 'Administrator' }); const put = (i, now) => A.putImport({ holds: [{ place: `g:bm|dca|bm-windows|x${i}`, info: { corpName: '폴란드', kindName: 'k', scope: 'group', group: `x${i}`, who: 'svc@corp.example' }, item: { place: `g:bm|dca|bm-windows|x${i}`, scope: 'group', corp: 'dca', kind: 'bm-windows', base: 'bm-windows', family: 'bm', groupId: `x${i}`, input: { auth: 'domain', username: 'svc', domain: 'CORP', password: `Dead#${i}` }, servers: [], phase: 'save' } }], record: { file: 'x', total: 1, kinds: [], counts: {} } }, { by: 'own', now });
  const next = (pw) => apply(csv(own('v1', 'svc', pw, { kind: 'bm-windows', auth: 'domain', domain: 'CORP' }))); const restart = () => K._resetAttemptsForTest();
  await next('Next#1'); assert.equal((await can()).holds, 1); const T = Date.now() + 5;   // 셋을 한 파일로(같은 때) 가져와 차례로 거부됐다
  for (const i of [1, 2, 3]) { assert.equal(put(i, T).ok, true); A.noteHold(A.listHolds().find((h) => h.group === `x${i}`).id, { why: '거부', rejected: true, now: T + i }); } restart(); assert.deepEqual([(await can()).holds, (await can()).blocked], [0, 1], '세 번 거부된 계정이다');
  // ENG-4: 거부된 뒤에 가져온 고친 값은 다시 시작해도 막히지 않는다 — 되짚기는 가져온 때와 거부된 때의 순서다
  await new Promise((r) => setTimeout(r, 25)); await next('Next#2'); assert.deepEqual([(await can()).holds, (await can()).blocked], [1, 0], '새 값이 풀었다'); restart(); assert.deepEqual([(await can()).holds, (await can()).blocked], [1, 0], '다시 시작해도 그대로다');
  reset(); mk('y1', { vcenterId: 'vcK' }); approve('y1', 'dcb'); H.ok = () => false; for (let i = 0; i < 3; i += 1) { assert.equal((await apply(csv(all('ymon', 'Same#1')))).held, 1); H.hook = async () => { await apply(csv(all('ymon', 'Same#1'))); }; const s = await JOB.startTest({ by: 'own' }); if (!s.ok) break; await s.finished; } assert.equal(H.seen.length, 3); assert.deepEqual([(await can()).holds, (await can()).blocked], [0, 1], '갈아 끼울 때마다 처음부터 세지 않는다'); assert.equal((await JOB.startTest({})).code, 'nothing');
});

/* ── 결과 · 못 붙는 대상(AV-1 · V-02 · AV-7) ─────────────────── */

test('R1 700건 — 거부된 것은 모두 싣고, 확인된 것은 수만, 나머지는 500건까지와 넘은 수. 도는 동안에는 최근 100건', async () => {
  reset(); mk('one'); await apply(csv(own('one', 'u', 'R#1'))); const l = APPLY.lastImport(); l.targets.length = 0; for (let i = 0; i < 700; i += 1) l.targets.push({ ref: `bm:none-${i}`, name: `v${i}`, who: `u${i}`, corpName: '폴란드', kindName: 'k', importId: 'im', at: 1, key: K.attemptKey({ username: `u${i}`, password: `x${i}` }), sig: '' });
  let mid = null; JOB._setImportTestForTest({ testRef: async ({ ref }) => { const i = Number(ref.slice(8)); if (i === 650) mid = JOB.jobView(); return i < 30 ? { ok: false, kind: 'auth-rejected', reason: '거부' } : i < 100 ? { ok: true } : i === 699 ? { ok: false, code: 'edge-delegated', reason: '엣지가 수집하는 서버입니다' } : { ok: false, kind: 'connect', reason: '닿지 않음' }; } });
  const ends = []; const j = await run({ onEnd: (e) => ends.push(e) }); assert.deepEqual([j.total, j.ok, j.rejected, j.failed, j.edge, j.cut], [700, 70, 30, 599, 1, 100]); assert.equal(j.results.filter((x) => x.result === 'rejected').length, 30, '앞에서 거부된 것이 사라졌다'); assert.equal(j.results.length, 530); assert.ok(!j.results.some((x) => x.result === 'ok')); assert.ok(mid.running && mid.results.length <= 100 && mid.results.at(-1).name !== 'v0');
  assert.deepEqual([ends.length, ends[0].rejects.length, ends[0].rejects[0]], [1, 30, { ref: 'bm:none-0', who: 'u0' }]); assert.equal((await can()).targets, 599, '여기서 시험할 수 없는 것은 목록에서 빠진다');
});

test('R2 엣지가 수집하는 서버 — 적용할 때 말하고, 시험할 수에 넣지 않는다', async () => {
  reset(); mk('e1', { agent: 'edge-pl' }); mk('d1'); const r = await apply(csv(own('e1', 'emon', 'E#1'), own('d1', 'dmon', 'D#1'))); assert.equal(r.saved, 2, r.reason); assert.match(r.note, /1건은 엣지가 수집하는 대상이라 접속 시험에서 빠집니다/); assert.equal((await can()).targets, 1); const j = await run(); assert.deepEqual([j.total, j.ok, (await JOB.startTest({})).code], [1, 1, 'nothing']);
  mk('d2'); await apply(csv(own('d2', 'dmon', 'D#2'))); BM.removeBmServer(raw('d2').id); const k = await run(); assert.deepEqual([k.failed, k.results[0].kind, (await JOB.startTest({})).code], [1, 'not-found', 'nothing'], '지워진 서버는 목록에 남지 않는다');
});

test('R4 거부된 뒤에 로그인이 통한 장비는 ‘이미 확인됨’ 이다 — 주기 수집이 멈춰 있어도 계정은 맞다(‘이미 거부된 것’ 으로 세지 않는다)', () => quiet(async () => {
  reset(); for (const d of SAN.listDevices()) SAN.deleteDevice(d.id); const P = await import('../src/sanswitch/poller.js'); const d = SAN.saveDevice({ name: 'pl-san-r4', host: '127.0.8.40', sshPort: PORT, type: 'brocade', collectMethod: 'ssh', username: 'admin', password: 'San#0', agent: '', enabled: true, datacenterId: 'dca' });
  assert.equal((await apply(csv(own('pl-san-r4', 'svc_r4', 'R4#1', { kind: 'network' })))).saved, 1); H.ok = () => false; await P.pollSanSwitchOnce(); assert.deepEqual((await can()).already, { ok: 0, rejected: 1 }); const ref = (await V.importRows()).rows.find((r) => r.name === 'pl-san-r4').ref;
  H.ok = () => true; await new Promise((r) => { setTimeout(r, 5); }); assert.equal((await TG.testRef({ ref })).ok, true); const state = async () => (await V.importRows()).rows.find((r) => r.ref === ref).state; assert.equal(await state(), 'ok', '저장된 비밀번호 그대로 통하면 연결 시험이 정지도 푼다(v3.131.1)');
  { const real = Date.now; Date.now = () => real() - 60_000; try { P.sanAuthGuard.markAuthStopped(d.id, SAN.getDeviceWithSecret(d.id), '거부'); } finally { Date.now = real; } } assert.equal(await state(), 'stopped', '앞선 거부의 정지가 남아 있어도'); assert.deepEqual(await can(), { holds: 0, targets: 0, blocked: 0, blockedNames: [], already: { ok: 1, rejected: 0 } }); assert.match((await JOB.startTest({})).reason, /이미 확인된 것 1건/); SAN.deleteDevice(d.id);
}));

test('R5 저장소를 읽지 못하면 0건이라고 하지 않는다 — 셀 수 없다고 말하고, 시험은 503(다시 눌러도 같은 상태라는 표지)으로 시작하지 않는다', () => quiet(async () => {
  reset(); mk('u1'); await apply(csv(own('u1', 'umon', 'U#1'))); const { persistent503Body } = await import('../src/util/persistent503.js'); const DBM = await import('../src/keyvault/db.js'); DBM._resetVaultDbForTest(); const F = DBM.FILE(); const good = fs.readFileSync(F); for (const f of [`${F}-wal`, `${F}-shm`]) fs.rmSync(f, { force: true }); fs.writeFileSync(F, Buffer.from('x'.repeat(4096))); A._resetKvAccountsForTest();
  try { const r = await JOB.testable(); assert.equal(r.testable, null); assert.match(r.error, /키볼트 저장소를 읽지 못해/); const t = await JOB.startTest({ by: 'own' }); assert.deepEqual([t.ok, t.status, t.code, persistent503Body(t), H.seen.length], [false, 503, 'keyvault-unreadable', true, 0]); assert.equal((await JOB.startTest({})).code, 'keyvault-unreadable', '못 시작한 시험이 자리를 붙잡지 않는다'); } finally { DBM._resetVaultDbForTest(); fs.writeFileSync(F, good); A._resetKvAccountsForTest(); }
}));

test('R3 두 사람이 함께 눌러도 하나만 돈다 — 목록을 읽는 사이에도', async () => {
  reset(); mk('s1'); await apply(csv(own('s1', 'u', 'S#1'))); const [a, b] = await Promise.all([JOB.startTest({ by: 'a' }), JOB.startTest({ by: 'b' })]); assert.deepEqual([a.ok, b.ok, b.code], [true, false, 'running']); assert.match(b.reason, /\(a\)/); await a.finished; assert.equal(H.seen.length, 1);
});

/* ── 되돌리기(AP-7 · AP-8) ───────────────────────────────────── */

test('U1 베어메탈을 되돌리면 넣은 때 · 옮긴 때 · 어디서 왔는지까지 돌아온다', async () => {
  reset(); mk('u1'); mk('u2'); await apply(csv(own('u1', 'umon', 'U#1'))); const rows = () => JSON.stringify(DB.openVaultDb().db.all('SELECT * FROM own_cred ORDER BY 1').map(({ sealed, updated_at, ...x }) => x)); const setAt = async () => (await V.importRows()).rows.filter((r) => r.level === 'target' && r.ref.startsWith('bm:')).map((r) => [r.name, r.setAt]); const before = [rows(), JSON.stringify(await setAt())]; await new Promise((r) => { setTimeout(r, 30); });
  const r = await sqlFail('INSERT ON kv_import', () => apply(csv(own('u1', 'umon', 'U#9'), own('u2', 'umon', 'U#9')))); assert.equal(r.ok, false); assert.match(r.reason, /한 건도 넣지 않았습니다\.$/); assert.equal(uses('u1'), 'umon/U#1'); assert.deepEqual([rows(), JSON.stringify(await setAt())], before);
});

test('U2 저장처 하나를 못 쓰면 — 다 돌아왔으면 그렇게, 정말 못 되돌린 곳이 있으면 그 이름을 말한다(그때는 ‘한 건도 넣지 않았습니다’ 라고 하지 않는다)', () => quiet(async () => {
  reset(); CVP.saveServer({ name: 'kr-cvp', host: '10.91.0.1', authMode: 'token', token: 'tok-1', agent: '', verifyTls: true, enabled: false, datacenterId: 'dcb' }); SAN.saveDevice({ name: 'kr-san', host: '10.92.0.1', type: 'brocade', username: 'admin', password: 'San#1', agent: '', enabled: false, datacenterId: 'dcb' });
  const buf = csv('한국,network,target,kr-cvp,,token,,,,,tok-2,,,', own('kr-san', 'admin', 'San#2', { corp: '한국', kind: 'network' })); const token = () => CVP.getServerWithSecret(CVP.listServers()[0].id).token; const F = fs.readdirSync(DIR).filter((f) => /^(cvp|sanswitch).*\.json$/.test(f)); const cvpF = F.find((f) => f.startsWith('cvp-servers')); const sanF = F.find((f) => f.startsWith('sanswitch-devices')); assert.ok(cvpF && sanF, F.join());
  const rename = fs.renameSync; let bad = () => false; fs.renameSync = (a, b) => { if (bad(path.basename(String(b)))) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return rename(a, b); };
  try {
    bad = (f) => f === sanF; const r = await apply(buf); assert.equal(r.ok, false); assert.match(r.reason, /한 건도 넣지 않았습니다\.$/); assert.doesNotMatch(r.reason, /되돌리지 못/); assert.equal(token(), 'tok-1');
    let k = 0; bad = (f) => f === sanF || (f === cvpF && (k += 1) > 1); const x = await apply(buf); assert.equal(x.ok, false); assert.match(x.reason, /되돌리지 못한 곳이 있습니다: CVP 서버 등록부/, x.reason); assert.doesNotMatch(x.reason, /한 건도 넣지 않았습니다/); assert.deepEqual(x.left, ['CVP 서버 등록부']); assert.ok(!/tok-|San#/.test(x.reason));
  } finally { fs.renameSync = rename; }
}));

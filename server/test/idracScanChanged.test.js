/**
 * 대역 스캔이 도는 사이에 바뀐 iDRAC · 이름(DNS)으로 등록한 iDRAC.
 *  수정 전(재현): ① 스캔이 장비에 대역 비밀번호로 로그인한 뒤, 나머지 주소를 훑는 동안 일괄 변경이 그 장비를 난수로 바꾸면 스캔 등록이 난수를 대역 비밀번호로 되돌려 쓰고 맞는 원장 값을 ‘거부됨’ 으로 적었다.
 *  ② host 가 이름인 등록 항목은 스캔이 같은 장비로 알아보지 못해, 주기 스캔이 대역 비밀번호를 보내고 둘째 줄을 만들었다.
 *  실제 등록부 · 원장 · 스캔 · 워커를 쓴다(장비 접속 없음 — 식별 함수만 바꿔 끼운다 · 중앙은 이 프로세스의 로컬 HTTP).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const plain = (dir) => { for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 })); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idrchg-')); process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL; plain(tmp);
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: '127.0.0.9', username: 'u', password: 'x', collectMode: 'site', remoteAgent: 'edge-a' }] }));
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src'); const dirs = [tmp];
after(() => { for (const d of dirs) try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const REG = await import('../src/idrac/registry.js'); const SA = await import('../src/idrac/scanAuth.js'); const JOBS = await import('../src/central/idracScanJobs.js');
const L = await import('../src/pwrotate/ledger.js'); const LK = await import('../src/pwrotate/idracLink.js'); const { pwDb } = await import('../src/pwrotate/db.js');

const COMMON = 'Range-Common#1'; const RND = 'Rand0m-A!'; const cred = { username: 'root', password: COMMON };
const row = (id) => REG.loadRegistry().find((s) => s.id === id); const ids = () => REG.loadRegistry().map((s) => s.id);
const seed = (list) => { if (ids().length) assert.equal(REG.removeServersBatch(ids()).ok, true); const r = REG.importServers(list.map((e) => ({ name: e.id, username: 'root', password: COMMON, vcenterId: 'vcA', ...e })), 'merge'); assert.equal(r.ok, true, JSON.stringify(r)); };
const rotate = (id, password = RND) => assert.equal(REG.updateServer(id, { password }, { pwBy: REG.PW_BY_ROTATE }).ok, true);
const quiet = async (fn) => { const w = console.warn; const l = console.log; const out = []; console.warn = (x) => out.push(String(x)); console.log = () => {}; try { return [await fn(), out]; } finally { console.warn = w; console.log = l; } };
const f = (n, o = {}) => ({ ip: `10.9.0.${n}`, vendor: 'dell', serviceTag: `TAG000${n}`, hostName: `h${n}`, ...o });
/** 스캔을 시작하고(등록부를 한 번 읽는다) 사이에 무엇인가 바뀐 뒤 등록한다. */
const scanThen = (change, found, o = {}) => { const p = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred }); change(); return REG.registerScanned(found, 'root', o.password || COMMON, o.mode || 'merge', '', '', { auto: true, scanStart: p.start, ...o.opt }); };

test('스캔하는 사이 바뀐 장비 — 저장된 계정 · 표지를 그대로 두고 덮은 장비로 세지 않는다 · 사이에 새로 등록된 줄 · 계정 이름이 바뀐 줄도 같다 · 콘솔이 몇 대인지 말한다(값 없음)', async () => {
  seed([{ id: 'SVR-1', host: '10.9.0.1' }, { id: '10.9.0.2', host: '10.9.0.2' }, { id: '10.9.0.3', host: '10.9.0.3' }]);
  const [r, logs] = await quiet(() => scanThen(() => {
    rotate('SVR-1'); rotate('10.9.0.2'); REG.updateServer('10.9.0.3', { username: 'svc', password: 'Svc#1' });
    REG.importServers([{ id: 'NEW-4', name: 'n4', host: 'https://10.9.0.4', username: 'root', password: 'Hand#4' }], 'merge');
  }, [1, 2, 3, 4].map((n) => f(n))));
  assert.equal(r.ok, true); assert.deepEqual(REG.loadRegistry().map((s) => [s.id, s.username, s.password, s.pwBy || '']), [['SVR-1', 'root', RND, 'rotate'], ['10.9.0.2', 'root', RND, 'rotate'], ['10.9.0.3', 'svc', 'Svc#1', ''], ['NEW-4', 'root', 'Hand#4', '']]);
  assert.deepEqual([r.keptCreds, r.changedDuringScan, r.overwrote], [4, 4, undefined]); assert.equal(row('10.9.0.2').serviceTag, 'TAG0002', '식별 정보는 지금처럼 채운다');
  const line = logs.filter((x) => /스캔하는 사이/.test(x)); assert.equal(line.length, 1); assert.match(line[0], /4대/); assert.equal([RND, COMMON, 'Svc#1', 'Hand#4'].some((x) => logs.join().includes(x) || JSON.stringify(r).includes(x)), false);
});

test('스캔 전부터 틀린 저장값은 지금처럼 덮고 덮은 장비로 센다 · 이름 · 법인만 고친 것과 표지만 채운 것은 ‘바뀐 값’ 이 아니다 · 시작 모습을 주지 않은 호출은 예전 그대로다', () => {
  const list = [{ id: 'SVR-1', host: '10.9.0.1', password: 'Old#1' }, { id: 'SVR-2', host: '10.9.0.2', password: 'Old#2' }]; seed(list);
  let r = scanThen(() => { REG.updateServer('SVR-1', { name: '새 이름', datacenterId: 'DC7' }); assert.equal(REG.markRotated(['SVR-2']), 1); }, [f(1), f(2)]);
  assert.deepEqual([r.overwrote.map((x) => x.id), r.changedDuringScan, r.keptCreds], [['SVR-1', 'SVR-2'], undefined, undefined]); assert.deepEqual([row('SVR-1').password, row('SVR-2').password, row('SVR-2').pwBy, row('SVR-1').name], [COMMON, COMMON, undefined, '새 이름']);
  seed(list); rotate('SVR-1'); r = REG.registerScanned([f(1)], 'root', COMMON); assert.deepEqual([r.overwrote.map((x) => x.id), row('SVR-1').password], [['SVR-1'], COMMON]);
});

test('시작 모습은 값을 지니지 않는다 — 비밀번호 · 되돌릴 수 있는 꼴이 정책 객체 어디에도 없다', () => {
  seed([{ id: 'SVR-1', host: '10.9.0.1', password: RND }]); const p = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred }); assert.ok(p.start && Number.isFinite(p.start.at));
  const dump = []; const walk = (v, d = 0) => { if (d > 5) return; if (typeof v === 'string') dump.push(v); else if (v instanceof Map) for (const [k, x] of v) { walk(k, d + 1); walk(x, d + 1); } else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, d + 1); }; walk(p.start);
  for (const bad of [RND, Buffer.from(RND).toString('base64'), Buffer.from(RND).toString('hex')]) assert.equal(dump.some((x) => x.includes(bad)), false);
});

test('결과를 본 뒤 등록하는 길의 기억 — 찾은 주소마다 · 한 시간 · 4,096개까지 · 나중 스캔이 앞 스캔의 기억을 바꾼다', () => {
  seed([{ id: 'SVR-1', host: '10.9.0.1' }]); const e = row('SVR-1'); const start = SA.scanStartOf(REG.loadRegistry(), 1000); rotate('SVR-1'); const now = row('SVR-1'); const at = (ip, t = 2000) => SA.heldScanStart([{ ip }], t).at(ip);
  SA.holdScanStart([f(1), null, {}], start, 1000); const h = SA.heldScanStart([f(1), f(2)], 2000); assert.deepEqual([h.changed(now, '10.9.0.1'), h.changed(e, '10.9.0.1'), h.changed(now, '10.9.0.2'), h.at('10.9.0.1'), h.at('10.9.0.2')], [true, false, false, 1000, 0]);
  assert.deepEqual([at('10.9.0.1', 1000 + 3_599_999), at('10.9.0.1', 1000 + 3_600_000)], [1000, 0]); SA.holdScanStart([f(1)], SA.scanStartOf(REG.loadRegistry(), 5000), 5000); assert.equal(SA.heldScanStart([f(1)], 6000).changed(now, '10.9.0.1'), false);
  SA.holdScanStart(Array.from({ length: 4096 }, (_, i) => ({ ip: `10.50.${i >> 8}.${i & 255}` })), start, 6000); assert.deepEqual([at('10.9.0.1', 7000), at('10.50.0.0', 7000), at('10.50.15.255', 7000)], [0, 1000, 1000]); for (const bad of [null, 'x', {}]) assert.equal(SA.heldScanStart(bad).at('x'), 0);
});

const u2 = (p) => JSON.stringify(pathToFileURL(path.join(SRC, p)).href);
/** 자식 프로세스 — 식별(probeIdrac)만 바꿔 끼운다. box = 장비의 지금 비밀번호 · hook(ip) = 그 주소를 찌르는 순간에 일어나는 일. body 가 out 을 채운다. */
async function child(body) {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'idrchg2-')); dirs.push(cfg); plain(cfg);
  const u = (p) => JSON.stringify(pathToFileURL(path.join(SRC, p)).href); const names = Object.keys(await import('../src/idrac/redfish.js'));
  const stub = `{${names.map((n) => `${JSON.stringify(n)}: ${n === 'probeIdrac' ? '(...a) => probe(...a)' : n === 'fetchPower' ? 'async () => ({ watts: 100 })' : /^[A-Z_]+$/.test(n) ? '0' : "() => { throw new Error('stub'); }"}`).join(', ')}}`;
  const script = `import { mock } from 'node:test'; import http from 'node:http'; const sent = []; const box = new Map(); let hook = async () => {}; const logs = []; const dell = { ok: true, isIdrac: true, vendor: 'dell', redfish: true, authFailed: false };
    const probe = async (ip, user, pw) => { sent.push(ip); await hook(ip); return !box.has(ip) ? { ok: false, reason: 'timeout' } : box.get(ip) === pw ? { ...dell, serviceTag: 'TAG000' + ip.split('.').pop(), hostName: 'h' + ip.split('.').pop() } : { ...dell, authFailed: true, reason: '거부' }; };
    mock.module(${u('idrac/redfish.js')}, { namedExports: ${stub} }); console.warn = (x) => logs.push(String(x)); console.log = (x) => logs.push(String(x)); console.error = () => {}; const out = {}; const im = (p) => import(${JSON.stringify(pathToFileURL(SRC).href)} + '/' + p);
    const REG = await im('idrac/registry.js'); const L = await im('pwrotate/ledger.js'); const { pwDb } = await im('pwrotate/db.js'); const { config } = await im('config.js'); const cred = { username: 'root', password: 'Range#1' }; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const until = async (fn) => { for (let i = 0; i < 400 && !fn(); i += 1) await wait(5); };
    REG.importServers([1, 2].map((n) => ({ id: 'SVR-' + n, name: 'n' + n, host: '10.9.0.' + n, username: 'root', password: n === 1 ? 'Range#1' : 'Old#2', vcenterId: 'vcA', datacenterId: 'DC1' })), 'merge'); for (const n of [1, 2]) box.set('10.9.0.' + n, 'Range#1');
    const commit = async (id, value) => { await L.planValues('o', 'c', [{ key: 'idrac:' + id, account: 'root', value }]); await L.markSent('o', 'idrac:' + id, 'root'); const r = await L.commitVerified('o', 'c', 'idrac:' + id, 'root', { oldValue: 'x', method: 'random' }); if (!r.ok) throw new Error('원장'); };
    // 일괄 변경 한 대: 장비 → 등록부 → 원장. SVR-1 의 로그인 응답이 나간 뒤, 느린 주소(.9)를 기다리는 동안 일어난다.
    const rotate = async (ledger = true) => { box.set('10.9.0.1', 'Rand-1'); const r = REG.updateServer('SVR-1', { password: 'Rand-1' }, { pwBy: REG.PW_BY_ROTATE }); if (!r.ok) throw new Error('등록부'); if (ledger) await commit('SVR-1', 'Rand-1'); };
    const ips = '10.9.0.1\\n10.9.0.2\\n10.9.0.9'; const reg = () => REG.loadRegistry().map((x) => [x.id, x.password, x.pwBy || '']);
    ${body}
    out.leak = ['Range#1', 'Rand-1', 'Old#2'].some((x) => logs.join().includes(x)); process.stdout.write('\\n@@' + JSON.stringify(out)); process.exit(0);`;
  const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--experimental-sqlite', '--input-type=module', '-e', script], { env: { ...process.env, CONFIG_DIR: cfg, NODE_NO_WARNINGS: '1', DATA_SOURCE: 'live' }, encoding: 'utf8', timeout: 60_000 });
  assert.ok(res.stdout.includes('@@'), res.stderr || res.stdout); return JSON.parse(res.stdout.split('@@').pop());
}
const HOOK = "let done = 0; hook = async (ip) => { if (ip !== '10.9.0.9' || done) return; done = 1; await wait(60);"; // .9 는 응답이 늦은 주소 — 앞 두 대는 이미 답했다
/** 관리 라우트(실제) — post(경로, 본문). */
const API = `const { registerIdracScan } = await im('routes/admin/idracScan.js'); const { createRequire } = await import('node:module'); const express = createRequire(${u2('index.js')})('express'); const router = express.Router(); registerIdracScan(router); const app = express(); app.use(express.json()); app.use((q, _s, n) => { q.user = { username: 'full', role: 'admin', scope: null }; n(); }); app.use('/api', router); const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
    const post = async (p, b) => { const r = await fetch('http://127.0.0.1:' + srv.address().port + '/api/idrac/' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return r.json(); };`;
const KEPT = [['SVR-1', 'Rand-1', 'rotate'], ['SVR-2', 'Range#1', '']];

test('중앙 대역 스캔(수동 · 주기) — 훑는 사이 난수로 바뀐 장비를 되돌려 쓰지 않고 원장에도 거부 표지를 남기지 않는다 · 스캔 전부터 틀렸던 저장값은 덮고 표지를 남긴다', async () => {
  for (const manual of [true, false]) {
    const o = await child(`const SR = await im('idrac/scanRanges.js'); const SP = await im('idrac/scanPoller.js'); await commit('SVR-2', 'Old#2'); await wait(5); const sv = SR.saveScanRanges({ datacenterId: 'DC1', service: 's1', ranges: ['10.9.0.1', '10.9.0.2', '10.9.0.9'], ...cred, enabled: true, mode: 'merge' }); out.sv = sv.ok;
      ${HOOK} await rotate(); }; const r = await SP.runIdracScanOnce(${manual ? '{ id: SR.listScanRanges()[0].id, manual: true }' : '{}'}); out.done = done; out.reg = reg(); out.stale = (await pwDb()).all('SELECT key FROM ledger_stale').map((x) => x.key); out.over = SR.listScanRanges()[0].lastRun.overwrote ?? 0; out.found = r.found;`);
    assert.deepEqual([o.sv, o.done, o.leak], [true, 1, false]);
    if (manual) assert.deepEqual([o.reg, o.stale, o.over, o.found], [KEPT, ['idrac:SVR-2'], 1, 2]);
    else assert.deepEqual([o.reg, o.stale, o.over, o.found], [[KEPT[0], ['SVR-2', 'Old#2', '']], [], 0, 1], '주기는 SVR-2 에 로그인하지 않는다');
  }
});

test('등록부를 갱신하지 않는 변경이 훑는 사이에 끝나면 — 저장값은 원래 틀렸으니 덮지만 맞는 원장 값을 ‘거부됨’ 이라 하지 않는다(대역 스캔 · 결과를 본 뒤 등록)', async () => {
  const late = "box.set('10.9.0.2', 'Rand-2'); await commit('SVR-2', 'Rand-2');"; const mark = 'await wait(150); out.stale = (await pwDb()).all("SELECT key FROM ledger_stale").map((x) => x.key); out.reg = reg()[1];';
  const a = await child(`const SR = await im('idrac/scanRanges.js'); const SP = await im('idrac/scanPoller.js'); SR.saveScanRanges({ datacenterId: 'DC1', service: 's1', ranges: ['10.9.0.2', '10.9.0.9'], ...cred, enabled: true, mode: 'merge' }); ${HOOK} ${late} }; await SP.runIdracScanOnce({ id: SR.listScanRanges()[0].id, manual: true }); ${mark} out.over = SR.listScanRanges()[0].lastRun.overwrote;`);
  assert.deepEqual(a, { stale: [], reg: ['SVR-2', 'Range#1', ''], over: 1, leak: false });
  const b = await child(`${API} const s = await post('scan', { ips, ...cred }); await wait(5); ${late} await post('register-scanned', { found: s.found, ...cred }); ${mark}`); assert.deepEqual(b, { stale: [], reg: ['SVR-2', 'Range#1', ''], leak: false });
});

test('엣지 현지 스캔 · 할당 스캔 — 같은 규칙이고, 중앙에 ‘덮었다’ 고 알리지 않는다', async () => {
  const a = await child(`${HOOK} await rotate(false); }; const s = await (await im('idrac/localScan.js')).runLocalIdracScan({ ips, ...cred, rangeId: 'r1', trigger: 'manual' }); out.reg = reg(); out.over = s.overwrote;`);
  assert.deepEqual([a.reg, a.over, a.leak], [KEPT, [{ ip: '10.9.0.2', username: 'root' }], false]);
  const b = await child(`const srv = http.createServer((q, s) => { q.resume(); q.on('end', () => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(/assignment/.test(q.url) ? { assigned: true, ips, ...cred } : { ok: true })); }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    config.agent = { ...config.agent, name: 'edge-a', centralUrl: 'http://127.0.0.1:' + srv.address().port, autoRegister: true }; ${HOOK} await rotate(false); }; const s = await (await im('agent/scanner.js')).runAgentScan(); out.reg = reg(); out.err = s.error ?? null; out.done = done;`);
  assert.deepEqual([b.err, b.done, b.reg], [null, 1, [KEPT[0], ['SVR-2', 'Old#2', '']]]);
});

test('스캔과 등록을 나눠 하는 길(중앙 API · 엣지 등록 잡) — 스캔한 뒤 등록하기 전에 바뀐 장비를 덮지 않는다 · 기억은 한 번만 쓰고, 앞선 스캔이 없는 등록은 예전 그대로다', async () => {
  // 표지는 응답이 나간 뒤에 남는다 — 정해 둔 150ms 만 기다리던 판은 기계가 바쁘면 표지보다 먼저 읽어 실패했다(20번에 7번). 기대한 수가 될 때까지 기다린 뒤 조금 더 본다
  const c = await child(`${API} const stale = async (n) => { const db = await pwDb(); const get = () => db.all('SELECT key FROM ledger_stale').map((x) => x.key); await until(() => get().length >= n); await wait(100); return get(); };
    await commit('SVR-2', 'Old#2'); await wait(5); const s = await post('scan', { ips, ...cred }); out.found = s.found.map((x) => x.ip); await rotate(); const r = await post('register-scanned', { found: s.found, ...cred }); out.kept = r.changedDuringScan; out.reg = reg(); out.stale = await stale(1); await post('register-scanned', { found: s.found.slice(0, 1), ...cred }); out.reg2 = reg(); out.stale2 = await stale(2);`);
  assert.deepEqual([c.found, c.kept, c.reg, c.stale], [['10.9.0.1', '10.9.0.2'], 1, KEPT, ['idrac:SVR-2']]); assert.deepEqual([c.reg2[0], c.stale2.sort()], [['SVR-1', 'Range#1', ''], ['idrac:SVR-1', 'idrac:SVR-2']], '다시 등록하는 것은 사람이 새로 고른 일이다');
  const e = await child(`let jobs = []; const results = []; const srv = http.createServer((q, s) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { s.setHeader('content-type', 'application/json'); if (/idrac-scan-jobs/.test(q.url)) { s.end(JSON.stringify({ jobs })); jobs = []; } else { if (/scan-result/.test(q.url)) results.push(JSON.parse(b)); s.end('{"ok":true}'); } }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    config.agent = { ...config.agent, name: 'edge-a', centralUrl: 'http://127.0.0.1:' + srv.address().port, autoRegister: true }; const W = await im('agent/idracScanWorker.js'); jobs = [{ reqId: 'q1', action: 'scan', ips, ...cred, noRegister: true }]; await W.runIdracScanWorkerOnce(); out.before = reg(); await rotate(false);
    jobs = [{ reqId: 'q2', action: 'register', found: results[0].found, ...cred }]; await W.runIdracScanWorkerOnce(); out.reg = reg(); out.over = results.find((x) => x.reqId === 'q2').overwrote;`);
  assert.deepEqual([e.before, e.reg, e.over], [[['SVR-1', 'Range#1', ''], ['SVR-2', 'Old#2', '']], KEPT, [{ ip: '10.9.0.2', username: 'root' }]]);
});

const put = async (key, value) => { await L.planValues('o', 'c', [{ key, account: 'root', value }]); await L.markSent('o', key, 'root'); assert.equal((await L.commitVerified('o', 'c', key, 'root', { oldValue: 'x', method: 'random' })).ok, true); };
const stale = async () => (await pwDb()).all('SELECT key FROM ledger_stale ORDER BY key').map((r) => r.key); const settle = () => new Promise((r) => setTimeout(r, 150));

test('원장 표시 — 스캔이 시작된 뒤에 바꾼 계정에는 거부 표지를 남기지 않는다 · 앞서 바꾼 계정은 남긴다', async () => {
  const db = await pwDb(); await put('idrac:SVR-1', RND); await put('idrac:SVR-2', RND); db.run("UPDATE ledger SET changed_at = 1000 WHERE key = 'idrac:SVR-1'"); db.run("UPDATE ledger SET changed_at = 2001 WHERE key = 'idrac:SVR-2'"); const over = [1, 2].map((n) => ({ id: `SVR-${n}`, ip: `10.9.0.${n}`, username: 'root' }));
  const [n] = await quiet(() => LK.noteScanOverwrites(over, [cred], { since: 2000 })); assert.equal(n, 1); assert.deepEqual(await stale(), ['idrac:SVR-1']);
  db.run('DELETE FROM ledger_stale'); await quiet(() => LK.noteScanOverwrites(over, [cred])); assert.deepEqual(await stale(), ['idrac:SVR-1', 'idrac:SVR-2'], '언제 시작했는지 모르면 예전 그대로다'); db.run('DELETE FROM ledger_stale'); db.run('DELETE FROM ledger');
});

test('늦게 온 엣지 회신 — 스캔을 맡긴 뒤에 바꾼 장비는 표시하지 않는다(엣지가 다시 가져가도 처음 맡긴 때를 본다) · 앞서 바꾼 장비는 표시한다 · 등록 잡은 그 목록을 찾은 스캔을 맡긴 때를 본다', async () => {
  const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }], vms: [], hosts: [] };
  seed([{ id: 'SVR-1', host: '10.9.0.1' }, { id: 'SVR-2', host: '10.9.0.2' }]); const over = [1, 2].map((n) => ({ ip: `10.9.0.${n}`, username: 'root' })); const db = await pwDb(); const wait = () => new Promise((r) => setTimeout(r, 5));
  await quiet(async () => {
    await put('idrac:SVR-2', RND); await wait(); const id = JOBS.enqueueIdracScan('edge-a', { ips: '10.9.0.1\n10.9.0.2', ...cred }); JOBS.takeIdracScanJobs('edge-a'); await wait(); await put('idrac:SVR-1', RND); await wait(); JOBS.reapClaims(Date.now() + 10 * 60_000); JOBS.takeIdracScanJobs('edge-a');
    assert.equal(JOBS.setIdracScanResult(id, { scanned: 2, found: [], overwrote: over }), true); await settle(); assert.deepEqual(await stale(), ['idrac:SVR-2']); db.run('DELETE FROM ledger_stale'); db.run('DELETE FROM ledger');
    // 스캔 잡(등록 보류) → 그 뒤에 바뀜 → 등록 잡. 등록 잡이 만들어진 때는 변경보다 뒤지만, 로그인된 것은 스캔 때의 일이다
    await put('idrac:SVR-2', RND); await wait(); const s = JOBS.enqueueIdracScan('edge-a', { ips: '10.9.0.1\n10.9.0.2', ...cred, noRegister: true }); JOBS.takeIdracScanJobs('edge-a'); const found = [f(1), f(2)]; JOBS.setIdracScanResult(s, { scanned: 2, found, foundCount: 2 }); await wait(); await put('idrac:SVR-1', RND); await wait();
    const g = JOBS.enqueueIdracRegister('edge-a', { found, ...cred }); JOBS.takeIdracScanJobs('edge-a'); assert.equal(JOBS.setIdracScanResult(g, { scanned: 0, found, registered: 2, overwrote: over }), true); await settle(); assert.deepEqual(await stale(), ['idrac:SVR-2']); db.run('DELETE FROM ledger_stale'); db.run('DELETE FROM ledger');
  });
});

test('원장 표시 — 같은 장비가 두 번 등록돼 있으면 스캔이 덮은 줄과 원장을 적은 줄이 달라도 표시한다(중앙 · 엣지) · 태그가 달라 같은 장비인지 모르는 줄은 중앙에서는 건드리지 않는다', async () => {
  const db = await pwDb(); const clear = () => { db.run('DELETE FROM ledger_stale'); db.run('DELETE FROM ledger'); }; clear(); const both = async (tag2, over, o) => { seed([{ id: 'SVR-1', host: '10.9.0.1', serviceTag: 'TAG0001' }, { id: '10.9.0.1', host: 'https://10.9.0.1:443', serviceTag: tag2 }]); clear(); await put('idrac:SVR-1', RND); await quiet(() => LK.noteScanOverwrites([over], [cred], o)); const r = await stale(); clear(); return r; };
  assert.deepEqual(await both('tag0001', { id: '10.9.0.1', ip: '10.9.0.1', username: 'root' }), ['idrac:SVR-1'], '전에는 덮은 줄의 번호로만 찾아 빠졌다'); assert.deepEqual(await both('TAG0009', { id: '10.9.0.1', ip: '10.9.0.1', username: 'root' }), []);
  const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }], vms: [], hosts: [] };
  for (const tag2 of ['TAG0001', 'TAG0009']) assert.deepEqual(await both(tag2, { ip: '10.9.0.1', username: 'root' }, { agent: 'edge-a' }), ['idrac:SVR-1'], '그 엣지의 망에서 그 주소에 대역 비밀번호로 로그인됐다 — 그 주소의 원장 값은 모두 맞지 않는다');
});

const NAMED = { id: 'SVR-2', host: 'idrac-esx2.corp.local', serviceTag: 'TAG0002', hostNames: ['esx2', '10.9.0.2'], vcenterId: 'vcA' };

test('이름으로 등록한 장비 — 주기 스캔은 이름 칸의 주소로 알아보고 대역 비밀번호를 보내지 않는다 · 주소로 등록한 줄의 이름 칸(서버 OS 의 주소 · 옛 주소) · 다른 포트 · OME · 같은 비밀번호는 해당하지 않는다', () => {
  seed([NAMED, { id: 'SVR-3', host: '10.9.0.30', hostNames: ['10.9.0.3'], password: 'x#3' }, { id: 'SVR-4', host: 'h4.corp.local:8443', hostNames: ['10.9.0.4'], password: 'x#4' }, { id: 'OME', type: 'ome', host: 'ome.corp.local', hostNames: ['10.9.0.5'], password: 'x#5' }, { id: 'SVR-6', host: 'h6.corp.local', hostNames: ['10.9.0.6'] },
    { id: 'SVR-7', host: 'h7.corp.local', hostNames: ['10.9.0.7'], password: 'x#7' }, { id: 'IP-7', host: '10.9.0.7' }]); rotate('SVR-2');
  const all = [2, 3, 4, 5, 6, 7, 9].map((n) => `10.9.0.${n}`); const p = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: true });
  assert.deepEqual(all.map((ip) => p.skip(ip)), ['own-password', null, null, null, null, null, null], '.7 은 그 주소로 등록된 줄이 먼저다'); assert.deepEqual([...p.ownSkipped].sort(), ['10.9.0.2', 'idrac-esx2.corp.local'], '법인 교체가 그 줄을 지우지 않게 이름도 남긴다');
  const m = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: false }); assert.deepEqual([m.skip('10.9.0.2'), m.own('10.9.0.2'), m.own('10.9.0.6')], [null, true, false]);
});

test('예전 스캔이 만들어 둔 둘째 줄(번호 = 주소)이 있어도 — 이름으로 등록한 줄이 난수로 바뀐 같은 장비에는 옛 공통 비밀번호를 다시 보내지 않는다 · 태그가 둘 다 있고 다르면 주소로 등록된 줄대로다', () => {
  const skip = (tag2, tag1 = 'TAG0002', turned = true) => { seed([{ ...NAMED, serviceTag: tag1 }, { id: '10.9.0.2', host: 'https://10.9.0.2', serviceTag: tag2 }]); if (turned) rotate('SVR-2'); return SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: true }).skip('10.9.0.2'); };
  // 태그가 비었거나 자리표시 값이면 다른 장비인지 알 수 없다 — 전에는 ‘주소로 등록된 줄대로’ 로 고정해, 태그 없이 등록한 난수 장비에 공통 비밀번호를 두 번 보냈다(재현 · 나머지는 idracScanNamed.test.js)
  assert.deepEqual([skip('tag0002 '), skip('TAG0009'), skip(''), skip('To Be Filled By O.E.M.', 'To Be Filled By O.E.M.'), skip('TAG0002', 'TAG0002', false)], ['own-password', null, 'own-password', 'own-password', null]);
});

test('이름으로 등록한 장비의 등록 — 서비스 태그가 같으면 그 줄에 잇는다(이름 칸에 주소가 없어도) · 태그가 없거나 다르거나 자리표시 값이면 새 줄이다 · 주소로 등록한 장비가 옮겨 간 것은 예전처럼 새 줄이다', () => {
  seed([{ ...NAMED, password: 'Old#2', name: '사람이 붙인 이름', enabled: false, hostNames: ['esx2'] }]); let r = REG.registerScanned([f(2, { serviceTag: 'tag0002 ' })], 'root', COMMON, 'merge', '', 'DC1', { scanRangeId: 'r1', auto: true });
  assert.deepEqual(ids(), ['SVR-2']); const a = row('SVR-2'); assert.deepEqual([a.host, a.name, a.password, a.enabled, a.vcenterId, a.datacenterId, a.scanRangeId, r.overwrote], ['https://idrac-esx2.corp.local', '사람이 붙인 이름', COMMON, false, 'vcA', 'DC1', undefined, [{ id: 'SVR-2', ip: '10.9.0.2', username: 'root' }]]);
  seed([{ ...NAMED, id: '10.9.0.2', name: '사람이 붙인 이름', datacenterId: 'DC2' }]); REG.registerScanned([f(2)], 'svc', 'Svc#1', 'merge', '', 'DC1', { scanRangeId: 'r1', auto: true }); const c = row('10.9.0.2'); assert.deepEqual([ids(), c.name, c.datacenterId, c.username, c.password, c.scanRangeId], [['10.9.0.2'], '사람이 붙인 이름', 'DC2', 'root', COMMON, undefined], '번호가 주소여도 접속처를 이름으로 고친 줄은 사람이 정한 항목이다');
  for (const [mine, theirs, host] of [['', 'TAG0002'], ['TAG0002', ''], ['TAG0002', 'TAG0009'], ['To Be Filled By O.E.M.', 'To Be Filled By O.E.M.'], ['TAG0002', 'TAG0002', '10.9.0.77']]) {
    seed([{ ...NAMED, serviceTag: mine, ...(host ? { host } : {}), password: 'Own#2' }]); r = REG.registerScanned([f(2, { serviceTag: theirs })], 'root', COMMON, 'merge', '', '', { auto: true });
    assert.deepEqual([ids(), row('SVR-2').password, r.overwrote], [['SVR-2', '10.9.0.2'], 'Own#2', undefined], `${mine}/${theirs}/${host || ''}`);
  }
});

test('이름으로 등록한 장비 — 로그인을 보지 못한 발견은 이름 칸의 주소가 맞으면 새 줄을 만들지 않고 그 줄도 바꾸지 않는다 · 태그가 둘 다 있고 다르면 다른 장비다 · 같은 줄에 두 주소가 걸려도 로그인된 결과를 되돌리지 않는다', () => {
  seed([NAMED]); rotate('SVR-2'); const was = JSON.stringify(row('SVR-2')); const u = (n, o) => f(n, { serviceTag: '', loginUnknown: true, ...o });
  let r = REG.registerScanned([u(2)], 'root', COMMON, 'merge', 'vcZ', 'DC1', { scanRangeId: 'r1', auto: true }); assert.deepEqual([r.ok, ids(), JSON.stringify(row('SVR-2')), r.keptCreds], [true, ['SVR-2'], was, 1]);
  r = REG.registerScanned([u(2, { serviceTag: 'TAG0009' })], 'root', COMMON); assert.deepEqual(ids(), ['SVR-2', '10.9.0.2']);
  seed([{ id: 'SVR-3', host: '10.9.0.30', hostNames: ['10.9.0.3'] }]); REG.registerScanned([u(3)], 'root', COMMON); assert.deepEqual(ids(), ['SVR-3', '10.9.0.3'], '주소로 등록한 줄의 이름 칸은 서버 OS 의 주소일 수 있다');
  for (const order of [[f(2), u(3)], [u(3), f(2)]]) { seed([{ ...NAMED, password: 'Old#2', hostNames: ['10.9.0.2', '10.9.0.3'] }]); r = REG.registerScanned(order, 'root', COMMON); assert.deepEqual([ids(), row('SVR-2').password, r.overwrote.length], [['SVR-2'], COMMON, 1]); }
});

test('법인 교체 — 로그인하지 않고 건너뛴 이름 등록 장비를 지우지 않는다', () => {
  const list = [{ ...NAMED, datacenterId: 'DC1', scanRangeId: 'r1' }, { id: '10.9.0.3', host: '10.9.0.3', datacenterId: 'DC1', scanRangeId: 'r1' }, { id: '10.9.0.8', host: '10.9.0.8', datacenterId: 'DC1', scanRangeId: 'r1' }]; seed(list); rotate('SVR-2');
  const p = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: true }); p.skip('10.9.0.2'); assert.equal(REG.registerScanned([f(3)], 'root', COMMON, 'replace-datacenter', '', 'DC1', { scanRangeId: 'r1', scanRanges: '10.9.0.0/24', auto: true, keepAddrs: p.ownSkipped, scanStart: p.start }).ok, true); assert.deepEqual(ids(), ['SVR-2', '10.9.0.3']);
});

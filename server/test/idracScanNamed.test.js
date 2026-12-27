/**
 * 이름(DNS)으로 등록한 난수 iDRAC — 주기 스캔은 그 장비에 대역 비밀번호를 보내지 않는다(idrac/scanAuth.js ⑥ ⑧ · policygv-2 ①).
 *  수정 전(재현): 이름 칸에 서버 이름만 있거나, 이름 칸에 주소가 있어도 서비스 태그가 비어 있고 예전 스캔의 둘째 줄이 있으면 대역 비밀번호를 두 번 보내 거부됐다(계정 잠금 · 포탈 IP 차단).
 *  실제 등록부 · 스캔을 쓴다(장비 접속 없음). 이름 풀이는 주입하거나 dns.lookup 을 바꿔 끼운다 — 실제 DNS 를 부르지 않는다.
 */
import './_isolateConfig.js';
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idrname-')); process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const REG = await import('../src/idrac/registry.js'); const SA = await import('../src/idrac/scanAuth.js'); const { scanForIdracs } = await import('../src/idrac/scan.js'); const { runLocalIdracScan } = await import('../src/idrac/localScan.js'); const SP = await import('../src/idrac/scanPoller.js'); const SR = await import('../src/idrac/scanRanges.js');
const realLookup = dns.lookup; const realConnect = net.Socket.prototype.connect; const sent = [];
net.Socket.prototype.connect = function connect(...a) { const o = Array.isArray(a[0]) ? a[0][0] : a[0]; sent.push(String(o?.host || '')); setImmediate(() => this.destroy(new Error('막음'))); return this; };   // 어디로도 나가지 않는다
after(() => { dns.lookup = realLookup; net.Socket.prototype.connect = realConnect; try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
beforeEach(() => { SA._resetNameLookupForTest(); sent.length = 0; });

const RND = 'Rand0m-A!'; const COMMON = 'Range-Common#1'; const cred = { username: 'root', password: COMMON }; const ids = () => REG.loadRegistry().map((s) => s.id);
const seed = (list, turned = ['SVR-2']) => { if (ids().length) assert.equal(REG.removeServersBatch(ids()).ok, true); const r = REG.importServers(list.map((e) => ({ name: e.id, ...cred, ...e })), 'merge'); assert.equal(r.ok, true, JSON.stringify(r)); for (const id of turned) assert.equal(REG.updateServer(id, { password: RND }, { pwBy: REG.PW_BY_ROTATE }).ok, true); };
const N2 = { id: 'SVR-2', host: 'idrac-2.corp.local', hostNames: ['esx-2'] }; const quiet = async (fn) => { const { warn, log } = console; const out = []; console.warn = (x) => out.push(String(x)); console.log = () => {}; try { return [await fn(), out]; } finally { console.warn = warn; console.log = log; } };
const pol = (lookup, o = {}) => SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: true, names: { lookup, ...o.names }, ...o.policy });
const table = (map) => { const asked = []; const f = async (name) => { asked.push(name); const v = map[name]; if (!v || v instanceof Error) throw v || Object.assign(new Error('nx'), { code: 'ENOTFOUND' }); return v.map((address) => ({ address, family: 4 })); }; f.asked = asked; return f; };

test('이름 칸의 주소 — 서비스 태그를 모르면(비었거나 자리표시 값) 그 장비일 수 있어 주기 스캔이 로그인하지 않는다 · 둘 다 알고 다르면 다른 장비다 · 수동 스캔의 대수와 등록 줄 잇기는 태그까지 같을 때만 그대로', () => {
  const go = (mine, theirs, periodic = true) => { seed([{ ...N2, serviceTag: mine, hostNames: ['10.9.0.2'] }, ...theirs.map((serviceTag, i) => ({ id: `R${i}`, host: i ? `https://10.9.0.2:443` : '10.9.0.2', serviceTag }))]); const p = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic }); return [p.skip('10.9.0.2'), p.own('10.9.0.2'), [...p.ownSkipped].sort()]; };
  const skipped = ['own-password', true, ['10.9.0.2', 'idrac-2.corp.local']]; const none = [null, false, []];
  assert.deepEqual([go('', ['TAG2']), go('TAG2', ['']), go('', ['']), go('To Be Filled By O.E.M.', ['TAG2']), go('TAG2', ['tag2'])], [skipped, skipped, skipped, skipped, skipped], '예전 스캔이 만든 둘째 줄이 있어도 같다(재현) · 법인 교체가 두 줄 모두 남긴다');
  assert.deepEqual([go('TAG2', ['TAG9']), go('TAG2', ['TAG9', ''])], [none, none], '그 주소의 장비가 무엇인지 안다 — 다른 장비다'); assert.deepEqual([go('', ['TAG2'], false), go('TAG2', ['TAG2'], false)], [[null, false, []], [null, true, []]], '넓힌 것은 주기 스캔이 로그인하지 않는 데까지다');
  seed([{ ...N2, hostNames: ['10.9.0.2'] }, { id: 'R0', host: '10.9.0.2' }]); assert.equal(REG.updateServer('SVR-2', { password: COMMON }, { pwBy: REG.PW_BY_ROTATE }).ok, true); assert.equal(SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: true }).skip('10.9.0.2'), null, '일괄 변경이 넣은 값이 대역의 값과 같으면 막을 까닭이 없다');
  seed([{ ...N2, hostNames: ['10.9.0.2'] }]); REG.registerScanned([{ ip: '10.9.0.2', vendor: 'dell', serviceTag: 'TAG2' }], 'root', COMMON, 'merge'); assert.deepEqual([ids(), REG.loadRegistry()[0].password], [['SVR-2', '10.9.0.2'], RND], '계정을 고치는 데는 여전히 태그가 필요하다');
});

test('이름만 있는 장비 — 주기 스캔을 시작할 때 이름을 풀어 그 주소에 로그인하지 않는다 · 묻는 것은 난수로 바꾼 기본 포트의 이름 등록 장비뿐이다 · 수동 스캔은 묻지 않는다 · 못 풀면 지금과 같다', async () => {
  seed([{ id: 'SVR-6', host: 'idrac-6.corp.local', hostNames: ['10.1.1.6'] }, N2, { id: 'SVR-3', host: 'idrac-3.corp.local' }, { id: 'SVR-4', host: 'idrac-4.corp.local:8443' }, { id: 'SVR-5', host: '10.9.0.5' }], ['SVR-2', 'SVR-4', 'SVR-5', 'SVR-6']);
  const look = table({ 'idrac-2.corp.local': ['10.9.0.2', 'FD00::2'], 'idrac-6.corp.local': ['10.9.0.6'] }); const p = pol(look); assert.equal(p.skip('10.9.0.2'), null, '전제 — 풀기 전에는 모른다'); await p.prepare();
  assert.deepEqual(look.asked, ['idrac-2.corp.local', 'idrac-6.corp.local'], '주소가 어디에도 없는 장비를 먼저 묻는다'); assert.deepEqual(['10.9.0.2', 'fd00::2', '10.9.0.6', '10.1.1.6', '10.9.0.3'].map((ip) => p.skip(ip)), ['own-password', 'own-password', 'own-password', 'own-password', null], '이름 칸의 주소는 서버 OS 의 것일 수 있다 — 접속처의 이름도 푼다'); assert.equal(p.ownSkipped.has('idrac-2.corp.local'), true);
  const m = pol(look, { policy: { periodic: false } }); await m.prepare(); assert.deepEqual([look.asked.length, m.own('10.9.0.2')], [2, false]);
  SA._resetNameLookupForTest(); const bad = pol(table({})); const [, logs] = await quiet(() => bad.prepare()); assert.equal(bad.skip('10.9.0.2'), null); assert.match(logs.join(), /이름으로 등록한 iDRAC 1대의 주소를 알아내지 못했습니다/, '이름 칸에 주소가 있는 장비는 세지 않는다'); assert.equal(logs.join().includes(RND), false);
  const again = await quiet(() => pol(table({})).prepare()); assert.deepEqual(again[1], [], '같은 말을 대역마다 되풀이하지 않는다'); SA._resetNameLookupForTest(); await pol(async () => null).prepare(); assert.equal(pol(look).skip('10.9.0.2'), null);
});

test('같은 주소에 태그가 다른 등록 줄이 있으면 풀어낸 주소도 이름 칸의 주소와 같은 규칙이다', async () => {
  for (const [tag, want] of [['TAG9', null], ['', 'own-password']]) { SA._resetNameLookupForTest(); seed([{ ...N2, serviceTag: 'TAG2' }, { id: '10.9.0.2', host: '10.9.0.2', serviceTag: tag }]); const p = pol(table({ 'idrac-2.corp.local': ['10.9.0.2'] })); await p.prepare(); assert.equal(p.skip('10.9.0.2'), want, tag); }
});

test('이름 풀이의 한도 — 한 번에 둘까지 · 정한 시간만 기다린다 · 앞 스캔에서 답하지 않은 것이 남아 있으면 더 띄우지 않는다 · 늦게 온 답은 다음 대역이 쓴다 · 못 물은 이름은 다음에 먼저 묻는다', async () => {
  const names = [1, 2, 3, 4].map((n) => ({ id: `S${n}`, host: `n${n}.lab` })); seed(names, names.map((s) => s.id)); const open = []; const hang = (name) => new Promise((ok) => { open.push([name, () => ok([{ address: `10.9.1.${name[1]}` }])]); });
  const t0 = Date.now(); const [p] = await quiet(async () => { const x = pol(hang, { names: { waitMs: 40 } }); await x.prepare(); return x; }); assert.ok(Date.now() - t0 < 2_000); assert.deepEqual([open.map(([n]) => n), p.skip('10.9.1.1')], [['n1.lab', 'n2.lab'], null]);
  await quiet(() => pol(hang, { names: { waitMs: 40 } }).prepare()); assert.equal(open.length, 2, '둘 다 아직 답이 없다 — 작업 스레드를 더 잡지 않는다');
  open[0][1](); await new Promise((r) => setImmediate(r)); assert.equal(open.length, 2, '시한이 지난 스캔은 이어서 묻지 않는다'); const look = table({ 'n3.lab': ['10.9.1.3'], 'n4.lab': ['10.9.1.4'] }); const q = pol(look); await quiet(() => q.prepare()); assert.deepEqual([look.asked, ['10.9.1.1', '10.9.1.2', '10.9.1.3', '10.9.1.4'].map((ip) => q.skip(ip))], [['n3.lab', 'n4.lab'], ['own-password', null, 'own-password', 'own-password']]); open[1][1]();
});

test('풀어 둔 주소 — 대역이 여럿이어도 10분 안에는 다시 묻지 않고 · 지나면 다시 물어 옮긴 주소를 따라간다 · 없는 이름이 되면 잊고 · 잠깐의 실패로는 잊지 않는다 · 한 번에 묻는 개수에 끝이 있다', async () => {
  seed([N2]); let now = 1_000_000; const at = { names: { now: () => now } }; const step = async (map) => { const look = table(map); const p = pol(look, at); await quiet(() => p.prepare()); return [look.asked.length, p.skip('10.9.0.2'), p.skip('10.9.0.22')]; }; const H = 'idrac-2.corp.local';
  assert.deepEqual(await step({ [H]: ['10.9.0.2'] }), [1, 'own-password', null]); now += 9 * 60_000; assert.deepEqual(await step({ [H]: ['10.9.0.22'] }), [0, 'own-password', null]); now += 2 * 60_000; assert.deepEqual(await step({ [H]: ['10.9.0.22'] }), [1, null, 'own-password']);
  now += 11 * 60_000; assert.deepEqual(await step({ [H]: Object.assign(new Error('again'), { code: 'EAI_AGAIN' }) }), [1, null, 'own-password']); now += 11 * 60_000; assert.deepEqual(await step({}), [1, null, null]);
  SA._resetNameLookupForTest(); const many = Array.from({ length: 600 }, (_, i) => `h${i}.lab`); const ask = async (list = many) => { const asked = []; const got = await SA.lookupNames(list, { lookup: async (n) => { asked.push(n); return [{ address: '10.9.9.9' }]; }, now: () => now }); return [asked.length, asked[0], got.size]; };
  assert.deepEqual([await ask(), (now += 5 * 60_000, await ask()), await ask()], [[512, 'h0.lab', 512], [88, 'h512.lab', 600], [0, undefined, 600]], '나머지는 다음 대역이 이어서 묻는다'); now += 5 * 60_000; assert.deepEqual(await ask(), [512, 'h0.lab', 600]); now += 10 * 60_000; assert.deepEqual(await ask(), [512, 'h512.lab', 600], '물은 지 오래된 이름부터다 — 뒤쪽 이름이 늘 빠지지 않게'); assert.deepEqual(await ask(['h7.lab']), [0, undefined, 1], '등록부에 없는 이름은 잊는다');
});

test('실제 스캔 세 길(중앙 주기 · 엣지 현지 주기 · 할당 스캔이 쓰는 본체) — 이름만으로 등록한 난수 장비에 한 번도 접속하지 않고 ‘자기 비밀번호로 등록된 장비’ 로 센다', async () => {
  dns.lookup = (h, o, cb) => { const f = typeof o === 'function' ? o : cb; setImmediate(() => (h === 'idrac-2.corp.local' ? f(null, o?.all ? [{ address: '10.9.0.2', family: 4 }] : '10.9.0.2', 4) : f(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })))); };
  try {
    seed([N2]); const main = await scanForIdracs({ ips: '10.9.0.2', ...cred, authPolicy: SA.makeScanAuthPolicy({ rangeId: 'assign', ...cred, periodic: true }) }); assert.deepEqual([main.ownPassword, main.ownPasswordSkipped, main.ownPasswordIps, main.unreachable], [1, 1, ['10.9.0.2'], 0]);
    SA._resetNameLookupForTest(); const [edge] = await quiet(() => runLocalIdracScan({ ips: '10.9.0.2', ...cred, rangeId: 'r1', trigger: 'periodic' })); assert.deepEqual([edge.ownPasswordSkipped, edge.unreachable], [1, 0]);
    SA._resetNameLookupForTest(); assert.equal(SR.saveScanRanges({ datacenterId: 'DC1', service: 's1', ranges: ['10.9.0.2-10.9.0.2'], ...cred, enabled: true, mode: 'merge' }).ok, true); const [, logs] = await quiet(() => SP.runIdracScanOnce({})); assert.equal(SR.listScanRanges()[0].lastRun.ownPasswordSkipped, 1, logs.join()); assert.deepEqual(sent, [], '그 장비로 나간 접속이 없다');
  } finally { dns.lookup = realLookup; }
});

/**
 * iDRAC 등록부의 비밀번호 출처 — 일괄 비밀번호 변경이 바꾼 서버마다 다른 비밀번호를 **여러 대가 함께 쓰는 값**(서버 등록의 공통 계정 · 엣지 배포 · 일괄 등록 · 대역 스캔)이 덮지 않는다.
 *  수정 전(재현): 분류가 적힌 CSV 를 그대로 다시 올리기만 해도 · 대역 스캔이 번호가 주소가 아닌 장비를 만나도 공통 값으로 돌아가거나 둘째 줄이 생겨, 수집이 거부로 멈췄다.
 *  실제 등록부 · 원장 · 정지 기록 · 서버 등록 분석/적용 · 엣지 회신 처리를 쓴다(장비 접속 없음 — 스캔은 식별 함수만 바꿔 끼운다).
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'idrpw-')); process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
fs.writeFileSync(path.join(tmp, 'security-session.json'), JSON.stringify({ settingsOwners: ['full'] })); fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: '127.0.0.9', username: 'u', password: 'x', collectMode: 'site', remoteAgent: 'edge-a' }] }));
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src'); const dirs = [tmp];
after(() => { for (const d of dirs) try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const REG = await import('../src/idrac/registry.js'); const SA = await import('../src/idrac/scanAuth.js'); const JOBS = await import('../src/central/idracScanJobs.js'); const { createAuthGuard } = await import('../src/util/authGuard.js'); const { idracAuthDev } = await import('../src/idrac/authDev.js');
// 가져오기는 모두 첫 시험보다 앞에 둔다 — 파일 중간에서 기다리면 앞 시험들이 끝난 것으로 보여 정리(after)가 먼저 돌고 설정 폴더가 지워진다
const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const CS = await import('../src/pwrotate/credsync.js'); const L = await import('../src/pwrotate/ledger.js'); const LK = await import('../src/pwrotate/idracLink.js'); const { config } = await import('../src/config.js'); const { pwDb, pwDbFile } = await import('../src/pwrotate/db.js');
const RND = 'Rand0m-A!'; const COMMON = 'Range-Common#1'; const row = (id) => REG.loadRegistry().find((s) => s.id === id); const ids = () => REG.loadRegistry().map((s) => s.id);
const seed = (list) => { if (ids().length) assert.equal(REG.removeServersBatch(ids()).ok, true); if (!list.length) return; const r = REG.importServers(list.map((e) => ({ name: e.id, username: 'root', password: RND, ...e })), 'merge'); assert.equal(r.ok, true, JSON.stringify(r)); };
const rotate = (id, password = RND) => { const r = REG.updateServer(id, { password }, { pwBy: REG.PW_BY_ROTATE }); assert.equal(r.ok, true); };

test('표지 — 서버 안의 호출만 붙인다(본문은 읽지 않는다) · 같은 값 · 비운 값 · 이름 수정은 남기고, 다른 값 · 주소 · 계정이 바뀌면 떨어진다 · 화면 응답에 실린다(비밀이 아니다)', () => {
  seed([{ id: 'a1', host: '10.9.0.1' }]); REG.updateServer('a1', { password: 'x#1', pwBy: 'rotate' }); assert.equal(row('a1').pwBy, undefined, '본문의 pwBy 는 읽지 않는다');
  rotate('a1'); assert.equal(row('a1').pwBy, 'rotate'); REG.updateServer('a1', { name: '새 이름' }); REG.updateServer('a1', { password: RND }); REG.updateServer('a1', { password: '' }); assert.deepEqual([row('a1').pwBy, row('a1').password], ['rotate', RND]);
  assert.equal(REG.listRegistry().find((s) => s.id === 'a1').pwBy, 'rotate'); assert.equal('password' in REG.listRegistry()[0], false);
  REG.updateServer('a1', { password: 'human#1' }); assert.equal(row('a1').pwBy, undefined, '사람이 화면에서 새로 넣었다');
  for (const [moved, body] of [['', { host: '10.9.0.2' }], ['', { username: 'svc' }], [RND, { host: '10.9.0.2', password: RND }]]) { seed([{ id: 'a1', host: '10.9.0.1' }]); rotate('a1'); REG.updateServer('a1', body); assert.deepEqual([row('a1').pwBy, row('a1').password || ''], [undefined, moved], '접속처가 바뀌면 비밀번호도 표지도 잇지 않는다 — 사람이 같은 값을 함께 넣었어도 그 장비에 넣은 값이다'); }
});

test('지키는 판정 — 표지가 있고 같은 장비(스킴 · 기본 포트 · 대소문자 차이는 같은 장비) · 같은 계정일 때만', () => {
  const e = { pwBy: 'rotate', host: 'https://10.9.0.1', username: 'root', password: '' }; const k = REG.keepsRotatedPassword;
  assert.deepEqual([k(e, {}), k(e, { host: '10.9.0.1:443', username: 'ROOT' }), k(e, { host: 'https://10.9.0.1:8443' }), k(e, { host: '10.9.0.2' }), k(e, { username: 'svc' }), k({ ...e, pwBy: undefined }, {}), k(null, {})], [true, true, false, false, false, false, false]);
  assert.deepEqual(['HTTPS://H1.Lab/', 'h1.lab:443', 'https://[2001:db8::1]', 'h1:8443', '', 'http://%%'].map(REG.endpointKey), ['h1.lab', 'h1.lab', '2001:db8::1', 'h1:8443', '', '']);
});

test('일괄 등록 — 일괄 변경이 바꾼 서버의 비밀번호는 덮지 않고 몇 대인지 말한다 · 다른 이름으로 등록된 같은 장비에 둘째 줄을 만들지 않는다 · 전체 교체와 다른 계정은 예외', () => {
  const add = (o = {}) => REG.bulkAddByIps({ ips: '10.9.0.1\n10.9.0.2\n10.9.0.3', username: 'root', password: COMMON, ...o });
  seed([{ id: '10.9.0.1', host: 'https://10.9.0.1:443' }, { id: 'SVR-2', host: '10.9.0.2' }, { id: '10.9.0.3', host: '10.9.0.3' }]); rotate('10.9.0.1'); rotate('SVR-2');
  const r = add(); assert.equal(r.rotatedKept, 2); assert.deepEqual(r.rotatedSkipped, [{ ip: '10.9.0.2', id: 'SVR-2' }]); assert.deepEqual(REG.loadRegistry().map((s) => [s.id, s.password, s.pwBy || '']), [['10.9.0.1', RND, 'rotate'], ['SVR-2', RND, 'rotate'], ['10.9.0.3', COMMON, '']]);
  add({ username: 'svc' }); assert.deepEqual([row('10.9.0.1').username, row('10.9.0.1').password, row('10.9.0.1').pwBy], ['svc', COMMON, undefined], '다른 계정을 명시했다'); assert.equal('rotatedKept' in add({ mode: 'replace' }), false);
  // 이름(DNS)으로 등록한 장비 — 이름 칸의 주소로 알아본다. 스캔은 건너뛰는데 일괄 등록만 공통 비밀번호로 둘째 줄을 만들었다(재현)
  seed([{ id: 'NAMED', host: 'idrac-9.corp', hostNames: ['10.9.0.2'] }]); rotate('NAMED'); const n = add({ ips: '10.9.0.2' }); assert.deepEqual([n.ok, n.added, n.rotatedKept, n.rotatedSkipped], [true, 0, 1, [{ ip: '10.9.0.2', id: 'NAMED' }]]); assert.match(n.rotatedReason, /이미 등록/); assert.deepEqual(REG.loadRegistry().map((s) => [s.id, s.password]), [['NAMED', RND]]);
  assert.equal(add({ ips: '10.9.0.2', username: 'svc' }).added, 1, '다른 계정을 명시하면 예전처럼 등록한다');
});

test('스캔 등록 — 이미 등록된 장비는 주소로 찾는다: 번호가 주소가 아니어도 둘째 줄을 만들지 않고, 사람이 정한 vCenter · 사용 여부 · 이름을 지킨다', () => {
  for (const loginUnknown of [true, undefined]) {
    seed([{ id: 'SVR-1', name: '사람이 붙인 이름', host: 'https://10.9.0.1', vcenterId: 'vcA', datacenterId: 'DC1', enabled: false, serviceTag: 'OLD1' }, { id: '10.9.0.2', name: 'n2', host: '10.9.0.2', vcenterId: 'vcA', datacenterId: 'DC1', enabled: false }]);
    const r = REG.registerScanned([1, 2, 3].map((n) => ({ ip: `10.9.0.${n}`, vendor: 'dell', hostName: `h${n}`, serviceTag: `T${n}`, ...(loginUnknown ? { loginUnknown } : {}) })), 'root', COMMON, 'merge', '', 'DC9', { scanRangeId: 'r1', auto: true });
    assert.equal(r.ok, true); assert.deepEqual(ids(), ['SVR-1', '10.9.0.2', '10.9.0.3']); const a = row('SVR-1'); const b = row('10.9.0.2');
    assert.deepEqual([a.name, a.vcenterId, a.datacenterId, a.enabled, b.vcenterId, b.enabled], ['사람이 붙인 이름', 'vcA', 'DC1', false, 'vcA', false]); assert.deepEqual([a.password, b.password], loginUnknown ? [RND, RND] : [COMMON, COMMON], '로그인됐으면 같은 계정의 저장값이 틀린 것이다');
    assert.deepEqual((r.overwrote || []).map((x) => [x.id, x.ip, x.username]), loginUnknown ? [] : [['SVR-1', '10.9.0.1', 'root'], ['10.9.0.2', '10.9.0.2', 'root']]); assert.equal(JSON.stringify(r).includes(RND) || JSON.stringify(r).includes(COMMON), false, '비밀번호는 싣지 않는다'); assert.equal(row('10.9.0.3').enabled, true);
  }
});

test('스캔 등록 — 다른 계정으로 로그인됐으면 사람이 정한 항목 · 일괄 변경이 바꾼 항목의 저장 계정을 둔다 · 번호만 같고 접속처가 다른 항목은 덮지 않는다', () => {
  seed([{ id: 'SVR-1', host: '10.9.0.1' }, { id: '10.9.0.2', host: '10.9.0.2' }, { id: '10.9.0.3', host: '10.9.0.77' }, { id: '10.9.0.4', host: '10.9.0.4' }]); rotate('10.9.0.2');
  const r = REG.registerScanned([1, 2, 3, 4].map((n) => ({ ip: `10.9.0.${n}`, vendor: 'dell' })), 'svc', COMMON, 'merge', '', '', { auto: true });
  assert.equal(r.keptCreds, 2); assert.deepEqual(REG.loadRegistry().map((s) => [s.id, s.host.replace('https://', ''), s.username, s.password, s.pwBy || '']), [['SVR-1', '10.9.0.1', 'root', RND, ''], ['10.9.0.2', '10.9.0.2', 'root', RND, 'rotate'], ['10.9.0.3', '10.9.0.77', 'root', RND, ''], ['10.9.0.4', '10.9.0.4', 'svc', COMMON, ''], ['scan-10.9.0.3', '10.9.0.3', 'svc', COMMON, '']]);
});

test('스캔 등록 — 목록을 새로 만드는 교체에서도 일괄 변경의 표지는 남는다 · 같은 주소에 줄이 둘이면 일괄 변경이 바꾼 줄을 본다(그 값이 틀렸음을 알려야 한다)', () => {
  seed([{ id: 'SVR-1', host: '10.9.0.1' }, { id: 'SVR-2', host: '10.9.0.2' }, { id: '10.9.0.3', host: '10.9.0.3' }]); for (const id of ids()) rotate(id);
  const f = (n, o = {}) => ({ ip: `10.9.0.${n}`, vendor: 'dell', ...o }); assert.equal(REG.registerScanned([f(1, { loginUnknown: true }), f(2), f(3)], 'svc', COMMON, 'replace').ok, true); assert.deepEqual(REG.loadRegistry().map((s) => [s.id, s.username, s.password, s.pwBy]), ['SVR-1', 'SVR-2', '10.9.0.3'].map((id) => [id, 'root', RND, 'rotate']));
  seed([{ id: '10.9.0.1', host: '10.9.0.1', password: COMMON }, { id: 'SVR-1', host: 'https://10.9.0.1/' }]); rotate('SVR-1'); const r = REG.registerScanned([f(1)], 'root', COMMON); assert.deepEqual(r.overwrote.map((x) => x.id), ['SVR-1']); assert.deepEqual([row('SVR-1').password, row('SVR-1').pwBy, ids().length], [COMMON, undefined, 2]);
});

test('법인 교체 — 일부러 로그인하지 않은 등록 장비(자기 비밀번호)는 ‘발견 안 됨’ 으로 지우지 않는다 · 사람이 정한 다른 법인을 교체 범위에 끌어들이지 않는다', () => {
  const list = [{ id: 'SVR-1', host: '10.9.0.1', datacenterId: 'DC2' }, { id: '10.9.0.2', host: '10.9.0.2', datacenterId: 'DC1', scanRangeId: 'r1' }, { id: '10.9.0.3', host: '10.9.0.3', datacenterId: 'DC1', scanRangeId: 'r1' }, { id: '10.9.0.8', host: '10.9.0.8', datacenterId: 'DC2', scanRangeId: 'r1' }];
  const go = (keepAddrs) => { seed(list); return REG.registerScanned([{ ip: '10.9.0.1', vendor: 'dell' }], 'root', COMMON, 'replace-datacenter', '', 'DC1', { scanRangeId: 'r1', scanRanges: '10.9.0.0/24', auto: true, keepAddrs }); };
  assert.equal(go(new Set(['10.9.0.2'])).ok, true); assert.deepEqual(ids(), ['SVR-1', '10.9.0.2', '10.9.0.8'], '.3 은 정말 발견되지 않았다 · .8 은 스캔하지 않은 법인(DC2)이다'); go(null); assert.deepEqual(ids(), ['SVR-1', '10.9.0.8']);
});

/* 정지 기록은 폴러가 처음 읽기 전에 적는다(실제 파일) */
seed([{ id: 'SVR-1', host: '10.9.0.1' }, { id: '10.9.0.2', host: '10.9.0.2', password: COMMON }, { id: 'SVR-3', host: '10.9.0.3', password: 'Stale#1' }, { id: 'SVR-4', host: '10.9.0.4', password: 'Stale#2' }, { id: 'SVR-5', host: 'https://10.9.0.5:8443' }, { id: 'SVR-6', host: '10.9.0.6', username: 'svc', password: COMMON }]); rotate('SVR-4', 'Stale#2');
{ const g = createAuthGuard({ file: 'idrac-auth-stops.json' }); for (const id of ['SVR-3', 'SVR-4']) g.markAuthStopped(id, idracAuthDev(row(id)), '거부(시험)'); }
test('주기 스캔 — 저장 비밀번호가 대역 값과 다른 등록 장비에는 로그인하지 않는다(보내기 전에 안다) · 손으로 넣은 값이 장비에서 거부된 것이 확인됐으면 대역 값으로 시도한다 · 일괄 변경의 값이면 그래도 보내지 않는다 · 수동은 시도하되 센다', () => {
  const list = [{ id: 'SVR-1', host: '10.9.0.1' }, { id: '10.9.0.2', host: '10.9.0.2', password: COMMON }, { id: 'SVR-3', host: '10.9.0.3', password: 'Stale#1' }, { id: 'SVR-4', host: '10.9.0.4', password: 'Stale#2' }, { id: 'SVR-5', host: 'https://10.9.0.5:8443' }, { id: 'SVR-6', host: '10.9.0.6', username: 'svc', password: COMMON }]; seed(list); rotate('SVR-4', 'Stale#2');
  const cred = { username: 'root', password: COMMON }; const p = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: true }); const all = [1, 2, 3, 4, 5, 6, 9].map((n) => `10.9.0.${n}`);
  assert.deepEqual(all.map((ip) => p.skip(ip)), ['own-password', null, null, 'own-password', null, 'own-password', null], '.5 는 다른 포트의 장비 · .6 은 다른 계정 · .9 는 처음 보는 장비'); assert.deepEqual([...p.ownSkipped], ['10.9.0.1', '10.9.0.4', '10.9.0.6']);
  const m = SA.makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic: false }); assert.deepEqual(all.map((ip) => [m.skip(ip), m.own(ip)]), [[null, true], [null, false], [null, false], [null, true], [null, false], [null, true], [null, false]]); assert.equal(m.ownSkipped.size, 0);
  assert.equal(SA.storedRefused(row('SVR-3')), true); assert.equal(SA.storedRefused(row('SVR-1')), false);
});

/** 자식 프로세스에서 식별(probeIdrac)만 바꿔 끼우고 실제 스캔 길을 돈다 — 그 밖의 장비 호출은 던진다(접속하지 않는다). body 는 out 에 결과를 채운다. */
async function child(body, { before = () => {} } = {}) {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'idrpw2-')); dirs.push(cfg); before(cfg); for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(cfg, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const u = (p) => JSON.stringify(pathToFileURL(path.join(SRC, p)).href); const names = Object.keys(await import('../src/idrac/redfish.js'));
  const stub = `{${names.map((n) => `${JSON.stringify(n)}: ${n === 'probeIdrac' ? '(...a) => probe(...a)' : n === 'fetchPower' ? 'async () => ({ watts: 100 })' : /^[A-Z_]+$/.test(n) ? '0' : "() => { throw new Error('stub'); }"}`).join(', ')}}`;
  const script = `import { mock } from 'node:test'; const sent = []; const box = new Map(); const dell = { ok: true, isIdrac: true, vendor: 'dell', redfish: true, authFailed: false };
    const probe = async (ip, user, pw) => { sent.push(ip); return !box.has(ip) ? { ok: false, reason: 'timeout' } : box.get(ip) === pw ? { ...dell, serviceTag: 'T' + ip.split('.').pop(), hostName: 'h' + ip.split('.').pop() } : { ...dell, authFailed: true, reason: '401' }; };
    mock.module(${u('idrac/redfish.js')}, { namedExports: ${stub} }); console.warn = () => {}; console.log = () => {}; console.error = () => {}; const out = {}; const im = (p) => import(${JSON.stringify(pathToFileURL(SRC).href)} + '/' + p);
    const REG = await im('idrac/registry.js'); const cred = { username: 'root', password: 'Range#1' };
    REG.importServers([['SVR-1', 1], ['SVR-2', 2]].map(([id, n]) => ({ id, name: id, host: '10.9.0.' + n, username: 'root', password: 'Rand-' + n, vcenterId: 'vcA', datacenterId: 'DC1' })), 'merge'); for (const n of [1, 2]) { REG.updateServer('SVR-' + n, { password: 'Rand-' + n }, { pwBy: 'rotate' }); box.set('10.9.0.' + n, 'Rand-' + n); } box.set('10.9.0.3', 'Range#1');
    ${body}
    process.stdout.write('\\n@@' + JSON.stringify(out)); process.exit(0);`;
  const res = spawnSync(process.execPath, ['--experimental-test-module-mocks', '--experimental-sqlite', '--input-type=module', '-e', script], { env: { ...process.env, CONFIG_DIR: cfg, NODE_NO_WARNINGS: '1', DATA_SOURCE: 'live' }, encoding: 'utf8', timeout: 60_000 }); const i = String(res.stdout).lastIndexOf('@@'); assert.ok(i >= 0, `자식 실패: ${res.stderr}`); return JSON.parse(res.stdout.slice(i + 2));
}

test('실제 스캔(식별만 바꿔 끼움) — 주기는 자기 비밀번호 장비에 보내지 않고 따로 센다(인증 실패 · 정지에 넣지 않는다) · 수동은 보내고 거부된 수를 말한다 · 엣지 회신에는 덮은 장비의 주소 · 계정만 싣는다', async () => {
  const [per, man, edge] = (await child(`const { makeScanAuthPolicy } = await im('idrac/scanAuth.js'); const { scanForIdracs } = await im('idrac/scan.js'); const ips = '10.9.0.1\\n10.9.0.2\\n10.9.0.3'; out.r = [];
    const pick = (s) => Object.fromEntries(['ownPassword', 'ownPasswordSkipped', 'ownPasswordFailed', 'ownPasswordIps', 'authFailed', 'authSkipped', 'foundCount', 'scanned'].map((k) => [k, s[k]]));
    for (const periodic of [true, false]) { sent.length = 0; const s = await scanForIdracs({ ips, ...cred, authPolicy: makeScanAuthPolicy({ rangeId: 'r1', ...cred, periodic }) }); out.r.push({ ...pick(s), sent: [...sent].sort() }); }
    box.set('10.9.0.2', 'Range#1'); const L = await (await im('idrac/localScan.js')).runLocalIdracScan({ ips, ...cred, rangeId: 'r1', trigger: 'manual' }); out.r.push({ overwrote: L.overwrote, registered: L.registered });`)).r;
  assert.deepEqual(per, { ownPassword: 2, ownPasswordSkipped: 2, ownPasswordFailed: 0, ownPasswordIps: ['10.9.0.1', '10.9.0.2'], authFailed: 0, authSkipped: 0, foundCount: 1, scanned: 3, sent: ['10.9.0.3'] });
  assert.deepEqual([man.ownPassword, man.ownPasswordSkipped, man.ownPasswordFailed, man.authFailed, man.sent.length], [2, 0, 2, 2, 3]); assert.deepEqual(edge.overwrote, [{ ip: '10.9.0.2', username: 'root' }]);
});

test('중앙 대역 스캔(runIdracScanOnce) — 주기는 난수 iDRAC 을 건드리지 않고 등록 · 법인 교체에서도 남긴다 · 사람이 누른 스캔이 새 장비(공통 비밀번호)로 덮으면 원장에 거부 표지를 남긴다 · 대수를 최근 결과 · 이력에 적는다', async () => {
  const o = await child(`const SR = await im('idrac/scanRanges.js'); const SP = await im('idrac/scanPoller.js'); const L = await im('pwrotate/ledger.js'); const { pwDb } = await im('pwrotate/db.js'); const db = await pwDb(); const LOG = await im('idrac/scanLog.js');
    for (const n of [1, 2]) { await L.planValues('o', 'c', [{ key: 'idrac:SVR-' + n, account: 'root', value: 'Rand-' + n }]); await L.markSent('o', 'idrac:SVR-' + n, 'root'); await L.commitVerified('o', 'c', 'idrac:SVR-' + n, 'root', { oldValue: 'x', method: 'random' }); }
    const sv = SR.saveScanRanges({ datacenterId: 'DC1', service: 's1', ranges: ['10.9.0.1-10.9.0.3'], ...cred, enabled: true, mode: 'replace-datacenter' }); out.sv = sv.ok; const id = SR.listScanRanges()[0].id; REG.importServers(['SVR-1', 'SVR-2'].map((x) => ({ id: x, scanRangeId: id })), 'merge'); const snap = async (r) => ({ sent: [...sent].sort(), found: r.found, reg: REG.loadRegistry().map((x) => [x.id, x.password, x.pwBy || '', x.vcenterId || '']), run: SR.listScanRanges()[0].lastRun, stale: db.all('SELECT key FROM ledger_stale').map((x) => x.key), skipped: r.ownPasswordSkipped });
    out.a = await snap(await SP.runIdracScanOnce({})); sent.length = 0; box.set('10.9.0.2', 'Range#1'); out.b = await snap(await SP.runIdracScanOnce({ id, manual: true })); await new Promise((r) => setTimeout(r, 50)); out.log = JSON.stringify(LOG.listIdracScanLog ? LOG.listIdracScanLog({ limit: 10 }) : LOG.readIdracScanLog({ limit: 10 }));`);
  assert.equal(o.sv, true); assert.deepEqual([o.a.sent, o.a.found, o.a.skipped, o.a.stale], [['10.9.0.3'], 1, 2, []]); assert.deepEqual(o.a.reg, [['SVR-1', 'Rand-1', 'rotate', 'vcA'], ['SVR-2', 'Rand-2', 'rotate', 'vcA'], ['10.9.0.3', 'Range#1', '', '']]); assert.deepEqual([o.a.run.ownPassword, o.a.run.ownPasswordSkipped, o.a.run.authFailed], [2, 2, 0]);
  assert.deepEqual(o.b.reg, [['SVR-1', 'Rand-1', 'rotate', 'vcA'], ['SVR-2', 'Range#1', '', 'vcA'], ['10.9.0.3', 'Range#1', '', '']]); assert.deepEqual(o.b.stale, ['idrac:SVR-2']); assert.deepEqual([o.b.run.ownPassword, o.b.run.ownPasswordFailed, o.b.run.overwrote], [2, 1, 1]); assert.match(o.log, /"ownPasswordSkipped":2/); assert.match(o.log, /"overwrote":1/); assert.equal(o.log.includes('Range#1') || o.log.includes('Rand-'), false);
});

const quiet = async (fn) => { const w = console.warn; const l = console.log; const out = []; console.warn = (x) => out.push(String(x)); console.log = () => {}; try { return [await fn(), out]; } finally { console.warn = w; console.log = l; } };
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note,class,purposes,role'; const acc = (name, username, password) => assert.equal(KS.saveAccount({ name, kind: 'idrac', corp: 'vcA', username, password }, { by: 'own' }).ok, true);
async function csv(lines) { const D = await RUN.defaultOnboardDeps(); const { ctx } = RUN.buildOnboardCtx({ D, corps: [{ id: 'vcA', name: 'KR-SEL' }], canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }); const a = await RUN.analyzeUpload(Buffer.from([HDR, ...lines].join('\r\n')), { ctx }); assert.equal(a.ok, true, JSON.stringify(a)); const [r] = await quiet(async () => RUN.applyOnboard(a.rows, { D, by: 'x' })); assert.equal(r.ok, true, JSON.stringify(r)); return { rows: a.rows, applied: r.applied, warn: a.rows.map((x) => x.warnings.map((w) => w.code).filter((c) => c.startsWith('idrac-rotated'))) }; }

test('엣지 스캔의 법인 교체도 로그인하지 않은 자기 비밀번호 장비를 남긴다 · 정지 기록 파일을 못 읽는 동안은 ‘거부가 확인됐다’ 고 보지 않는다(손으로 넣은 값에도 대역 값을 보내지 않는다)', async () => {
  const o = await child(`REG.importServers([{ id: 'SVR-1', scanRangeId: 'r1' }, { id: 'SVR-2', scanRangeId: 'r1' }, { id: 'SVR-9', name: 'x', host: '10.9.0.9', username: 'root', password: 'gone', datacenterId: 'DC1', scanRangeId: 'r1' }], 'merge'); REG.updateServer('SVR-2', { password: 'Hand#2' });
    const ips = '10.9.0.1\\n10.9.0.2\\n10.9.0.3'; const L = await (await im('idrac/localScan.js')).runLocalIdracScan({ ips, ...cred, rangeId: 'r1', datacenterId: 'DC1', mode: 'replace-datacenter', trigger: 'periodic' }); out.reg = REG.loadRegistry().map((x) => x.id); out.sent = sent; out.down = L.modeDowngraded; out.stop = (await im('idrac/poller.js')).idracAuthStopFor(REG.loadRegistry().find((x) => x.id === 'SVR-2'))?.unread ?? null;`, { before: (cfg) => fs.mkdirSync(path.join(cfg, 'idrac-auth-stops.json')) });
  assert.deepEqual(o, { reg: ['SVR-1', 'SVR-2', '10.9.0.3'], sent: ['10.9.0.3'], down: false, stop: true }, 'SVR-9(이 대역에서 등록됐고 이번에 없었다)만 교체가 지운다');
});

test('수집기가 원장과 다른 값으로 접속되고 있다 — 바꾼 뒤에 접속한 것만 근거다(실제 폴러 한 주기)', async () => {
  const o = await child(`const L = await im('pwrotate/ledger.js'); const LK = await im('pwrotate/idracLink.js'); const PV = await im('pwrotate/policyView.js'); const { pollNow } = await im('idrac/poller.js'); const t0 = Date.now();
    for (const n of [1, 2]) { await L.planValues('o', 'c', [{ key: 'idrac:SVR-' + n, account: 'root', value: 'Rand-' + n }]); await L.markSent('o', 'idrac:SVR-' + n, 'root'); await L.commitVerified('o', 'c', 'idrac:SVR-' + n, 'root', { oldValue: 'x', method: 'random', at: t0 - 60_000 }); }
    REG.updateServer('SVR-2', { password: 'Hand#2' }); await pollNow(); const why = async (at) => { const f = await LK.idracFacts({}); return Promise.all([1, 2].map((n) => f.why('idrac:SVR-' + n, { account: 'root', changedAt: at }))); }; out.after = await why(t0 - 60_000); out.before = await why(Date.now() + 60_000); out.st = PV.accountStatus({ phase: 'verified', changedAt: t0, method: 'random', why: out.after[1] });`);
  assert.deepEqual(o, { after: ['', 'other-value'], before: ['', ''], st: 'unknown' });
});

test('서버 등록(CSV) — 분류가 적힌 행 · 메모만 바꾼 행을 다시 올려도 일괄 변경의 비밀번호가 남고 그 사실을 말한다 · 다른 계정을 고르면 바뀌고 표지가 떨어진다', async () => {
  seed([]); acc('dc-idrac', 'ro', COMMON); acc('dc-idrac-2', 'admin2', 'Second#1'); const line = (n, note = '', cred = 'dc-idrac', host = `10.9.1.${n}`) => `s${n},KR-SEL,${host},${cred},TAG${n},,,,,central,,,${note},baremetal,,`;
  let r = await csv([line(1), line(2)]); assert.equal(r.applied.idrac, 2); const of = (n) => REG.loadRegistry().find((s) => s.name === `s${n}`);
  const s = await CS.syncStored({ key: `idrac:${of(1).id}`, host: of(1).host, channel: 'idrac', family: 'idrac', vcenterId: 'vcA' }, 'ro', RND); assert.deepEqual(s.updated, ['idrac']); assert.equal(of(1).pwBy, 'rotate', '일괄 변경의 저장 길이 표지를 남긴다');
  r = await csv([line(1), line(2)]); assert.deepEqual([of(1).password, of(1).pwBy, of(2).password], [RND, 'rotate', COMMON]); assert.equal(r.applied.idracKept, 1); assert.deepEqual(r.warn, [['idrac-rotated-kept'], []]);
  r = await csv([line(1, 'rack 7', 'dc-idrac', '10.9.1.1:443')]); assert.deepEqual([of(1).password, of(1).pwBy], [RND, 'rotate'], '같은 장비의 다른 표기를 적어도 접속처가 바뀐 것으로 읽혀 비밀번호가 버려지지 않는다'); assert.equal(r.rows[0].changes.includes('idrac_host'), false);
  r = await csv([line(1, '', 'dc-idrac-2')]); assert.deepEqual([of(1).username, of(1).password, of(1).pwBy], ['admin2', 'Second#1', undefined]); assert.deepEqual([r.warn, 'idracKept' in r.applied, r.applied.idracReplaced], [[['idrac-rotated-user']], false, 1], '덮는다고 말하고 센다');
  // 같은 값이 이미 저장돼 있으면(표지를 모르던 판) 재검증 · 다음 회차가 표지만 채운다
  await CS.syncStored({ key: `idrac:${of(1).id}`, host: of(1).host, channel: 'idrac', family: 'idrac', vcenterId: 'vcA' }, 'admin2', 'Second#1'); assert.equal(of(1).pwBy, 'rotate');
});

test('엣지 등록 배포 — 배포가 바뀔 때마다 돌아도 엣지에서 일괄 변경한 iDRAC 의 비밀번호를 엣지 공통 계정의 값으로 덮지 않고, 몇 대인지 센다', async () => {
  seed([]); const EA = await import('../src/bmusage/onboard/edgeApply.js'); const e = (n, over = {}) => ({ name: `e${n}`, corp: 'vcA', serviceTag: `ETAG${n}`, idracHost: `10.9.2.${n}`, idracCred: 'dc-idrac', osHost: '', enabled: null, cls: 'baremetal', apps: [], role: '', mounts: [], note: '', bindOk: true, ...over });
  const go = async (rows, sig) => (await quiet(() => EA.applyEdgeDeployment(rows, { sig, corps: [{ id: 'vcA', name: 'KR-SEL' }], myCorps: ['vcA'], currentTargets: async () => ({ targets: [], skipped: [] }) })))[0];
  let r = await go([e(1)], 'v1'); assert.equal(r.ok, true, JSON.stringify(r)); const of = (n) => REG.loadRegistry().find((s) => s.name === `e${n}`); assert.equal(of(1).password, COMMON); rotate(of(1).id);
  r = await go([e(1), e(2)], 'v2'); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual([of(1).password, of(1).pwBy, of(2).password, r.idracKept], [RND, 'rotate', COMMON, 1]);
});

test('스캔이 덮은 장비 — 원장의 값이 대역 값과 다르면 거부 표지를 남긴다 · 같으면(등록부만 낡음) 남기지 않는다 · 엣지 · 원장이 없는 설치본에서는 아무것도 하지 않는다', async () => {
  const own = config.agent; assert.equal(fs.existsSync(pwDbFile()), false, '여기까지 원장 DB 를 만든 적이 없다'); assert.equal(await LK.noteScanOverwrites([{ id: 'SVR-1', ip: '10.9.0.1', username: 'root' }], [{ username: 'root', password: COMMON }]), 0); assert.equal(await LK.fillRotateMarks(), 0); assert.equal(fs.existsSync(pwDbFile()), false);
  const db = await pwDb(); const put = async (key, value) => { await L.planValues('o', 'c', [{ key, account: 'root', value }]); await L.markSent('o', key, 'root'); assert.equal((await L.commitVerified('o', 'c', key, 'root', { oldValue: 'x', method: 'random' })).ok, true); }; await put('idrac:SVR-1', RND); await put('idrac:SVR-2', COMMON); await put('idrac:SVR-3', RND);
  const over = ['SVR-1', 'SVR-2'].map((id, i) => ({ id, ip: `10.9.0.${i + 1}`, username: 'ROOT' })); const cred = [{ username: 'root', password: COMMON }, null]; const stale = () => db.all('SELECT key FROM ledger_stale ORDER BY key').map((r) => r.key);
  try { config.agent = { ...own, centralUrl: 'http://c' }; assert.equal(await LK.noteScanOverwrites(over, cred), 0); } finally { config.agent = own; } assert.deepEqual(stale(), []);
  const [n, logs] = await quiet(() => LK.noteScanOverwrites(over, cred)); assert.equal(n, 1); assert.deepEqual(stale(), ['idrac:SVR-1']); assert.equal(logs.join().includes(RND) || logs.join().includes(COMMON), false); for (const [username, c] of [['svc', [{ username: 'svc', password: COMMON }]], ['root', [{ username: 'svc', password: COMMON }, null]], ['svc', cred]]) assert.equal(await LK.noteScanOverwrites([{ id: 'SVR-3', username }], c), 0, '다른 계정의 일이거나 그 스캔이 쓴 계정이 아니다'); assert.deepEqual(stale(), ['idrac:SVR-1']);
});

test('서버 등록 라우트 — 표지를 모르던 판이 바꾼 iDRAC 도 분석 전에 표지를 채워 덮지 않는다 · 엣지로 옮기는 행에는 엣지에 그 값이 없다고 알린다 · 응답에 비밀번호가 없다', async (t) => {
  seed([{ id: 'rt1', name: 'rt1', host: '10.9.3.1', serviceTag: 'RTAG1', vcenterId: 'vcA', username: 'ro' }, { id: 'rt2', name: 'rt2', host: '10.9.3.2', serviceTag: 'RTAG2', vcenterId: 'vcA', username: 'ro', password: 'Else#1' }]); for (const k of ['rt1', 'rt2']) { await L.planValues('o', 'c', [{ key: `idrac:${k}`, account: 'ro', value: RND }]); await L.markSent('o', `idrac:${k}`, 'ro'); await L.commitVerified('o', 'c', `idrac:${k}`, 'ro', { oldValue: 'x', method: 'random' }); }
  const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }], vms: [], hosts: [] }; const { registerBmOnboard } = await import('../src/routes/api/bmOnboard.js'); const express = (await import('express')).default; const router = express.Router();
  registerBmOnboard(router, { edgeOfFactory: async () => () => ({ agent: 'edge-a', online: true }), currentTargets: async () => ({ targets: [], skipped: [] }), listEdgeBmUsage: async () => [] }); const a = express(); a.use(express.json()); a.use((req, _r, next) => { req.user = { username: 'full', role: 'admin', scope: null }; next(); }); a.use('/api', router);
  const srv = await new Promise((r) => { const x = a.listen(0, '127.0.0.1', () => r(x)); }); t.after(() => srv.close());
  const go = async (via, cred) => (await quiet(async () => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/tools/bm-usage/onboard/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fileName: 'x.csv', data: Buffer.from([HDR, ...[1, 2].map((n) => `rt${n},KR-SEL,10.9.3.${n},${cred},RTAG${n},,,,,${via},,,memo,baremetal,,`)].join('\r\n')).toString('base64') }) }); const txt = await r.text(); assert.equal(r.status, 200, txt); assert.equal([RND, COMMON, 'Else#1'].some((x) => txt.includes(x)), false); return JSON.parse(txt).rows.map((x) => [x.action, x.warnings.map((w) => w.code).filter((c) => c.startsWith('idrac-rotated'))]); }))[0];
  assert.deepEqual((await go('central', 'dc-idrac')).map((x) => x[1]), [['idrac-rotated-kept'], []], '등록부의 값이 원장과 다른 rt2 는 일괄 변경의 값이 아니다'); assert.deepEqual([row('rt1').pwBy, row('rt2').pwBy], ['rotate', undefined]); assert.deepEqual((await go('edge', 'edge-ro')).map((x) => x[1]), [['idrac-rotated-edge'], []]);
});

test('스캔 결과를 사람이 등록 — 일괄 변경이 바꾼 장비를 덮으면 원장에 거부 표지를 남긴다', async (t) => {
  seed([{ id: 'SVR-7', host: '10.9.4.7', vcenterId: 'vcA' }]); rotate('SVR-7'); await L.planValues('o', 'c', [{ key: 'idrac:SVR-7', account: 'root', value: RND }]); await L.markSent('o', 'idrac:SVR-7', 'root'); await L.commitVerified('o', 'c', 'idrac:SVR-7', 'root', { oldValue: 'x', method: 'random' });
  const { registerIdracScan } = await import('../src/routes/admin/idracScan.js'); const express = (await import('express')).default; const router = express.Router(); registerIdracScan(router); const a = express(); a.use(express.json()); a.use((req, _r, next) => { req.user = { username: 'full', role: 'admin', scope: null }; next(); }); a.use('/api', router); const srv = await new Promise((r) => { const x = a.listen(0, '127.0.0.1', () => r(x)); }); t.after(() => srv.close()); const db = await pwDb(); db.run('DELETE FROM ledger_stale');
  await quiet(async () => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/idrac/register-scanned`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ found: [{ ip: '10.9.4.7', vendor: 'dell' }], username: 'root', password: COMMON }) }); const txt = await r.text(); assert.equal(r.status, 200, txt); assert.equal(txt.includes(COMMON) || txt.includes(RND), false); await new Promise((ok) => setTimeout(ok, 150)); });
  assert.deepEqual([ids(), row('SVR-7').password, row('SVR-7').pwBy, db.all('SELECT key FROM ledger_stale').map((r) => r.key)], [['SVR-7'], COMMON, undefined, ['idrac:SVR-7']]);
});

test('엣지 회신 — 덮은 장비는 주소 · 계정만 받아(200대까지) 그 엣지가 맡은 대상의 원장에만 표시한다 · 대역 밖의 주소는 버린다 · 이 칸을 모르는 엣지는 0 이 아니라 모름이다', async () => {
  const o = JOBS.sanitizeIdracScanData({ ownPassword: '3', ownPasswordSkipped: 2, ownPasswordFailed: -1, ownPasswordIps: ['10.9.0.1', {}], overwrote: [{ ip: '10.9.0.1', username: 'root', password: 'leak' }, { ip: 5 }, 'x', { ip: '10.9.0.2' }] });
  assert.deepEqual([o.ownPassword, o.ownPasswordSkipped, o.ownPasswordIps, o.overwrote], [3, 2, ['10.9.0.1'], [{ ip: '10.9.0.1', username: 'root' }]]); assert.equal(JOBS.sanitizeIdracScanData({ overwrote: Array.from({ length: 999 }, () => ({ ip: '1.1.1.1', username: 'r' })) }).overwrote.length, 200); const old = JOBS.sanitizeIdracScanData({ found: [] }); assert.deepEqual([old.ownPassword, old.ownPasswordSkipped, old.overwrote], [null, null, []]);
  // 실제 대상 목록 — 법인 vcA 를 엣지 edge-a 가 맡는다
  const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }], vms: [], hosts: [] };
  seed([{ id: 'SVR-1', host: '10.9.0.1', vcenterId: 'vcA' }, { id: 'SVR-3', host: '10.9.0.3', vcenterId: 'vcA' }]); const { loadTargets } = await import('../src/pwrotate/targets.js'); const exec = (await loadTargets('idrac')).rows.map((r) => r.exec); const db = await pwDb(); db.run('DELETE FROM ledger_stale'); const stale = () => db.all('SELECT key FROM ledger_stale').map((r) => r.key);
  const send = async (agent, ips) => { await quiet(async () => { const reqId = JOBS.enqueueIdracScan(agent, { ips, username: 'root', password: COMMON }); JOBS.takeIdracScanJobs(agent); assert.equal(JOBS.setIdracScanResult(reqId, { scanned: 1, found: [], ownPassword: 4, ownPasswordSkipped: 4, overwrote: [{ ip: '10.9.0.1', username: 'root' }, { ip: '10.9.0.3', username: 'root' }] }), true); const j = JOBS.getIdracScanResult(reqId); assert.equal(JSON.stringify(j).includes(COMMON), false); assert.ok(JSON.stringify(JOBS.getIdracScanJobLog(reqId)).includes('자기 비밀번호로 등록된 서버 4대')); await new Promise((ok) => setTimeout(ok, 150)); }); return stale(); };
  assert.deepEqual(exec, ['edge:edge-a', 'edge:edge-a']); assert.deepEqual(await send('edge-b', '10.9.0.1\n10.9.0.3'), [], '다른 엣지의 회신은 이 법인의 표지를 세우지 못한다'); assert.deepEqual(await send('edge-a', '10.9.0.1'), ['idrac:SVR-1'], '.3 은 이 잡의 대역 밖이다');
});

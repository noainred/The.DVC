import './_isolateConfig.js';
/**
 * pwrotateHunt3123h.test.js — v3.141 점검(2026-12-22 '버그 수정') H 축: 대상 목록 · AD(서버 쪽).
 *   H7~H9 말없이 빠지는 서버(`gaps`) · H10 쪽 나눔 검색의 하위 도메인 참조 · H11 덜 읽은 목록의 증거 · H12 이름 충돌 · Linux LAPS · 사람 지정 · H13 추가 대상의 실행 위치 ·
 *   H14 폴더(데이터센터 둘 · 최상위 · 구버전 엣지) · H16 vCLS · OME · H23 읽는 상한 · H24 사유 나누기 · E15 0대 · 배열 아님 · 좁힌 기준 DN · 성능(AD 표는 OS 회차만 · 법인 사이 양보).
 * AD 참조는 **실제 ldapjs 서버(TLS · 127.0.0.1)** 로 본다 — 가짜 `_ldap` 로는 이 결함이 보이지 않았다. 인증서는 시험 안에서 만든다(openssl 이 없으면 그 시험만 건너뛴다).
 * 서버 · 장비에는 접속하지 않는다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123h-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';
delete process.env.SSRF_ALLOW_LOOPBACK;
const wr = (name, obj) => fs.writeFileSync(path.join(tmp, name), JSON.stringify(obj));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) wr(f, { mode: 'encrypted', level: 1 });

const T = await import('../src/pwrotate/targets.js');
const A = await import('../src/pwrotate/ad.js');
const C = await import('../src/pwrotate/classify.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { store } = await import('../src/store.js');
const { _turnStats } = await import('../src/util/timeSlice.js');
const { vmPathOf } = await import('../src/svctree/build.js');
const Idr = await import('../src/idrac/registry.js');
const RI = await import('../src/collector/remoteInventory.js');
const B = await import('../src/bmstor/registry.js');
const db = await pwDb();

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const setVcs = (list) => wr('vcenters.json', { vcenters: list.map((v, i) => ({ name: v.id, host: `https://10.1.0.${i + 1}`, collectMode: 'direct', ...v })) });
let gen = 0;
/** 스냅샷을 통째로 바꾼다 — generatedAt 을 매번 새로 준다(함대 목록 캐시의 열쇠가 이 값이다). */
const setSnap = (snap) => { gen += 1; store.snapshot = { ...store.snapshot, initial: false, vcenters: [], vms: [], hosts: [], generatedAt: new Date(Date.UTC(2026, 11, 22) + gen * 1000).toISOString(), ...snap }; };
const LIN = 'Rocky Linux 9 (64-bit)'; const WIN = 'Microsoft Windows Server 2019 (64-bit)';
const vm = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `srv-${vc}-${n}`, guestOS: LIN, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, ipAddress: `10.0.${Math.floor(n / 250)}.${(n % 250) + 1}`, vcDcPath: 'DC1', folderPath: '/', folder: 'vm', ...o });
const stack = (hostName, domain) => ({ servers: [], nics: [], stack: { servers: [], search: [], dhcp: false, hostName, domain } });
const LOCAL = new Map([['vc1', { where: 'local' }]]);
const compose = (o) => T.composeTargets({ kind: 'os', vcenters: [{ id: 'vc1', name: 'A' }], execMap: LOCAL, ...o });
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]));
/** AD 행 목록 → loadTargets 가 만드는 것과 같은 모양의 법인 목록. */
const adCorp = (rows, complete = true) => { const a = { complete, names: new Map(), dns: new Map() }; for (const c of rows) { a.names.set(c.name, c); const d = String(c.dns || '').toLowerCase(); if (d) { if (!a.dns.has(d)) a.dns.set(d, c); const h = d.split('.')[0]; if (!a.dns.has(h)) a.dns.set(h, c); } } return a; };
const rec = (name, dns, o = {}) => ({ name, dns, dc: 0, laps: 0, ...o });
const LINK = { url: 'ldaps://dc.corp.example', baseDn: 'DC=corp,DC=example', bindDn: 'CN=reader,DC=corp,DC=example' };
const AD_PW = 'reader-pw';
const link = async (corp, o = {}) => { await A.saveLink(corp, { ...LINK, password: AD_PW, ...o }); };
const linkOf = (corp) => db.get('SELECT last_ok, last_reason, complete, count FROM ad_links WHERE corp = ?', corp);
const names = (corp) => db.all('SELECT name FROM ad_computers WHERE corp = ? ORDER BY name', corp).map((x) => x.name);
const comp = (name, o = {}) => ({ name, dns: `${name}.corp.example`, os: 'Windows Server 2019', lastLogon: null, disabled: false, dc: false, laps: null, ...o });
const sync = (corp, r) => A.syncCorp(corp, { _exec: 'local', _fetch: async () => ({ refsCounted: true, ...r }) });   // refsCounted — 하위 도메인 참조를 세는 판의 회신이다(반증 D-9)
const clean = () => { for (const t of ['ad_links', 'ad_computers', 'extra_targets', 'marks']) db.run(`DELETE FROM ${t}`); for (const b of B.listBmServers()) B.removeBmServer(b.id); fs.rmSync(path.join(tmp, 'collectors.json'), { force: true }); };

/* ── 실제 LDAP 서버(TLS) ─────────────────────────────────────────────── */

const require = createRequire(new URL('../package.json', import.meta.url));
const ldap = require('ldapjs'); const Attribute = require('@ldapjs/attribute');
const PAGED = '1.2.840.113556.1.4.319';
let pki = null; let pkiTried = false;
function pkiOf() {
  if (pkiTried) return pki;
  pkiTried = true;
  try {
    const dir = path.join(tmp, 'pki'); fs.mkdirSync(dir);
    const o = (args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
    const ec = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
    o(['req', '-x509', ...ec, '-days', '1', '-subj', '/CN=pw3123h-ca', '-keyout', 'ca.key', '-out', 'ca.crt', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
    o(['req', ...ec, '-subj', '/CN=localhost', '-keyout', 'srv.key', '-out', 'srv.csr']);
    fs.writeFileSync(path.join(dir, 'ext.cnf'), 'subjectAltName=IP:127.0.0.1,DNS:localhost\nextendedKeyUsage=serverAuth\n');
    o(['x509', '-req', '-in', 'srv.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '1', '-out', 'srv.crt', '-extfile', 'ext.cnf']);
    const rd = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
    pki = { ca: rd('ca.crt'), cert: rd('srv.crt'), key: rd('srv.key') };
  } catch { pki = null; }
  return pki;
}
const servers = [];
after(() => { for (const x of servers) { try { x.close(); } catch { /* 이미 닫힘 */ } } });
/** 가짜 AD — 쪽 나눔을 지키고, `refsOf(쪽 번호)` 가 준 참조를 그 쪽 앞에 보낸다. */
async function startAd({ entries, refsOf = () => [] }) {
  const srv = ldap.createServer({ certificate: pki.cert, key: pki.key }); const st = { pages: 0 };
  srv.on('error', () => {}); srv.on('clientError', () => {});
  srv.bind('', (req, res, next) => { if (String(req.credentials) !== AD_PW) return next(new ldap.InvalidCredentialsError()); res.end(); return next(); });
  srv.search('', (req, res, next) => {
    const pc = (req.controls || []).find((c) => c.type === PAGED); const size = pc ? Math.max(1, pc.value.size) : entries.length;
    const start = pc?.value.cookie?.length ? Number(pc.value.cookie.toString()) : 0; const end = Math.min(entries.length, start + size);
    for (const u of refsOf(st.pages)) res.send(new ldap.SearchReference({ messageId: res.id, referrals: [u], uris: [u] }));
    st.pages += 1;
    for (let i = start; i < end; i += 1) res.send(new ldap.SearchEntry({ messageId: res.id, objectName: `CN=${entries[i].name},OU=Servers,DC=corp,DC=example`, attributes: Object.entries(entries[i]).map(([type, v]) => new Attribute({ type, values: [String(v)] })) }));
    if (pc) { const c = new ldap.PagedResultsControl({ value: { size: entries.length, cookie: '' } }); if (end < entries.length) c.value = { size: entries.length, cookie: Buffer.from(String(end)) }; res.addControl(c); }
    res.end(); return next();
  });
  await new Promise((resolve, reject) => { srv.on('error', reject); srv.listen(0, '127.0.0.1', resolve); });
  servers.push(srv);
  return { st, fetch: () => A.fetchComputers({ ...LINK, url: `ldaps://127.0.0.1:${srv.address().port}`, caPem: pki.ca }, AD_PW, { deadlineMs: 30_000 }) };
}
const CHILD = 'ldap://child.corp.example/DC=child,DC=corp,DC=example';
const entry = (i, o = {}) => ({ name: `SRV${String(i).padStart(4, '0')}`, dNSHostName: `srv${String(i).padStart(4, '0')}.corp.example`, operatingSystem: 'Windows Server 2019', userAccountControl: 4096, ...o });

/* ── H10 ─────────────────────────────────────────────────────────────── */

test('H10: 쪽 나눔 검색에서도 하위 도메인 참조를 센다 — 그 목록은 끝까지 읽은 것이 아니다(실제 LDAP 서버 · TLS)', async (t) => {
  if (!pkiOf()) return t.skip('openssl 없음');
  const s1 = await startAd({ entries: [entry(1), entry(2), entry(3)], refsOf: (p) => (p === 0 ? [CHILD] : []) });
  const r = await s1.fetch();
  assert.equal(r.ok, true, r.reason); assert.equal(r.computers.length, 3);
  assert.equal(r.referrals, 1, '참조를 셌다'); assert.equal(r.complete, false, '하위 도메인이 남았다');
  return undefined;
});

test('H10: 같은 참조는 한 번만 센다(쪽마다 다시 와도) · 애플리케이션 파티션 · 구성 참조만이면 끝까지 읽은 것이다', async (t) => {
  if (!pkiOf()) return t.skip('openssl 없음');
  const many = Array.from({ length: 501 }, (_, i) => entry(i));   // 쪽 크기 500 — 두 쪽
  const s1 = await startAd({ entries: many, refsOf: (p) => (p === 0 ? [CHILD] : [CHILD, 'ldap://lab.corp.example/DC=lab,DC=corp,DC=example']) });
  const r = await s1.fetch();
  assert.equal(s1.st.pages, 2, '두 쪽으로 읽었다'); assert.equal(r.computers.length, 501);
  assert.equal(r.referrals, 2, '하위 도메인은 둘(child 는 두 번 왔지만 한 번만 센다)'); assert.equal(r.complete, false);
  const s2 = await startAd({ entries: [entry(1)], refsOf: () => ['ldap://DomainDnsZones.corp.example/DC=DomainDnsZones,DC=corp,DC=example', 'ldap://corp.example/CN=Configuration,DC=corp,DC=example'] });
  const z = await s2.fetch();
  assert.equal(z.referrals, 0); assert.equal(z.complete, true, '컴퓨터 계정이 사는 곳이 아닌 참조는 세지 않는다');
  return undefined;
});

test('H10: 쪽 나눔이 없는 응답(가짜 통로)의 참조는 지금처럼 한 번씩 센다', async () => {
  const { EventEmitter } = await import('node:events');
  const mk = (refs, { child = '' } = {}) => ({ createClient() { const c = new EventEmitter(); c.bind = (_d, _p, cb) => cb(null); c.unbind = (cb) => cb && cb(); c.destroy = () => {}; setImmediate(() => c.emit('connect'));
    c.search = (_b, _o, cb) => { const r = new EventEmitter(); if (child) r.childEmitter = new EventEmitter(); cb(null, r); setImmediate(() => { r.emit('searchEntry', { attributes: [{ type: 'name', values: ['SV1'] }] }); for (const x of refs) { r.emit('searchReference', x); if (child === 'both') r.childEmitter.emit('searchReference', x); } r.emit('end', { status: 0 }); }); }; return c; } });
  const f = (refs, o) => A.fetchComputers(LINK, 'x', { _ldap: mk(refs, o) });
  assert.equal((await f([{ uris: [CHILD] }])).referrals, 1);
  assert.equal((await f([{ uris: [CHILD] }, { uris: [CHILD.toUpperCase()] }])).referrals, 1, '대소문자만 다른 같은 주소');
  const odd = {}; assert.equal((await f([odd, odd, {}])).referrals, 2, '주소를 못 읽은 참조도 센다(모르면 끝까지 읽음이 아니다) — 같은 개체는 한 번');
  for (const child of ['outer', 'both']) assert.equal((await f([{ uris: [CHILD] }], { child })).referrals, 1, `안쪽 통로가 있어도 바깥으로 온 참조를 듣고, 양쪽으로 오면 한 번만 센다(${child})`);
});

/* ── H11 · H12 ───────────────────────────────────────────────────────── */

test('H11: 덜 읽은 목록이어도 찾은 증거는 쓴다 — 찾은 서버는 가입 + 그 행의 DC · LAPS, 못 찾은 서버만 모름', () => {
  const part = adCorp([rec('dc01', 'dc01.corp.example', { dc: 1 }), rec('app01', 'app01.corp.example', { laps: 1 })], false);
  assert.deepEqual(T.adStateOf('dc01', part), { ad: 'joined', dc: true, laps: false });
  assert.deepEqual(T.adStateOf('APP01.corp.example', part), { ad: 'joined', dc: false, laps: true });
  assert.deepEqual(T.adStateOf('web09', part), { ad: 'unknown', dc: null, laps: null }, '없는 것은 모름 — 덜 읽은 목록이다');
  const whole = { ...part, complete: true };
  assert.deepEqual(T.adStateOf('web09', whole), { ad: 'unjoined', dc: false, laps: false }, '끝까지 읽은 목록의 판정은 그대로');
  assert.equal(T.adStateOf('web09', whole, { guess: true }).ad, 'unknown');
  assert.equal(T.adStateOf('web09', undefined).ad, 'unknown', '연결이 없는 법인');
  const two = adCorp([rec('db01', '', { dc: 1 }), rec('db01-new', 'db01.corp.example', { laps: 1 }), rec('db02', 'DB02.Corp.Example.')]);
  assert.deepEqual(T.adStateOf('db01', two), { ad: 'joined', dc: true, laps: false }, '이름이 정확히 같은 행이 dNSHostName 이 같은 행보다 먼저다(지금처럼)');
  assert.equal(T.adStateOf('db02.corp.example', two).ad, 'joined', '끝에 점이 붙거나 대소문자가 다른 dNSHostName 도 같은 도메인이다');
});

test('H11: 읽기가 실패해 이전 목록만 남은 법인도 그 목록의 도메인 컨트롤러를 안다(실제 DB · 대상 목록까지)', async () => {
  clean(); setVcs([{ id: 'vc1' }]); await link('vc1');
  assert.equal((await sync('vc1', { ok: true, complete: true, computers: [comp('dc01', { dc: true }), comp('app01'), comp('web-a', { dns: 'web01.lab.example' }), comp('web-b', { dns: 'web01.corp.example', dc: true })], unreadable: 0, referrals: 0 })).complete, true);
  assert.equal((await sync('vc1', { ok: false, reason: '끊김' })).ok, false);
  setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }], vms: [vm('vc1', 1, { guestOS: WIN, dns: stack('dc01', 'corp.example') }), vm('vc1', 2, { guestOS: WIN, dns: stack('new07', 'corp.example') }), vm('vc1', 3, { guestOS: WIN, dns: stack('web01', 'corp.example') })] });
  const by = byKey((await T.loadTargets('os')).rows);
  assert.deepEqual([by['vm:vc1:vm-1'].ad, by['vm:vc1:vm-1'].adDc], ['joined', true]);
  assert.deepEqual([by['vm:vc1:vm-2'].ad, by['vm:vc1:vm-2'].adDc], ['unknown', null]);
  assert.deepEqual([by['vm:vc1:vm-3'].ad, by['vm:vc1:vm-3'].adDc], ['joined', true], '첫 마디가 같은 행이 둘이면 전체 이름이 같은 행을 쓴다');
});

test('H12 ①: 이름은 같아도 도메인이 다르면 그 컴퓨터가 아니다 — 가입도 미가입도 단정하지 않는다', () => {
  const ad = new Map([['vc1', adCorp([rec('web01', 'web01.corp.example', { dc: 1, laps: 1 }), rec('nodns', '', { dc: 1 })])]]);
  const w = (n, o) => vm('vc1', n, { guestOS: WIN, ...o });
  const rows = compose({ ad, vms: [
    w(1, { dns: stack('web01', 'branch.other') }),                       // Windows 는 이름과 도메인을 따로 답한다 — 다른 도메인의 web01
    w(2, { dns: stack('WEB01', 'CORP.Example') }),                       // 같은 도메인(대소문자)
    w(3, { dns: stack('web01', null) }),                                 // 도메인을 답하지 않았다 — 지금처럼 짧은 이름으로
    w(4, { dns: stack('nodns', 'branch.other') }),                       // AD 행에 dNSHostName 이 없다 — 지금처럼
    w(5, { dns: stack('web01.branch.other', null) }),                    // 전체 이름으로 답했다
    vm('vc1', 6, { dns: stack('web01.branch.other', 'branch.other') }),  // Linux 도 이름에 점이 있으면 전체 이름이다
    vm('vc1', 7, { dns: stack('web01', 'resolver.lan') }),               // Linux 의 도메인 칸은 리졸버 기본 도메인(resolv.conf)이다 — 그 서버의 도메인이 아니다
    w(8, { name: 'web01.branch.other', dns: null }),                     // 표시 이름으로 내려갔다 — 스스로 답한 이름이 아니므로 지금처럼
    w(9, { dns: stack('web01', 'branch.other '.repeat(30)) }),           // 도메인 칸이 이름 꼴이 아니다 — 도메인을 모르는 것으로
    w(10, { dns: stack('web01.corp.example', 'corp.example') }),         // 이름이 이미 전체 이름이다 — 도메인을 또 붙이지 않는다
    w(11, { dns: stack('web01', 'branch.other.') }),                     // 도메인 끝에 점이 붙어도 같은 도메인으로 읽는다
  ], bm: [{ id: 'p1', name: 'web01.branch.other', host: '10.9.0.1', vcenterId: 'vc1', os: 'windows' }, { id: 'p2', name: 'web01', host: '10.9.0.2', vcenterId: 'vc1', os: 'windows' }] });
  const by = byKey(rows); const st = (k) => [by[k].ad, by[k].adDc, by[k].laps];
  for (const n of [1, 5, 6, 11]) assert.deepEqual(st(`vm:vc1:vm-${n}`), ['unknown', null, null], `vm-${n}`);
  for (const n of [2, 3, 4, 8, 9, 10]) assert.deepEqual(st(`vm:vc1:vm-${n}`).slice(0, 2), ['joined', true], `vm-${n}`);
  assert.deepEqual(st('vm:vc1:vm-7').slice(0, 2), ['joined', true]);
  assert.deepEqual(st('bm:p1'), ['unknown', null, null], '서버 등록부의 전체 이름도 같다'); assert.equal(by['bm:p2'].ad, 'joined');
  assert.equal(T.filterTargets(rows, { ad: 'unjoined' }).length, 0, '미가입으로 단정하지 않는다');
  assert.equal(by['vm:vc1:vm-1'].hostName, 'web01', '행의 이름은 게스트가 답한 그대로 — 대조에만 전체 이름을 쓴다');
});

test('H12 ①: 첫 후보가 다른 도메인이면 dNSHostName 이 맞는 다른 행을 본다 · 15자로 잘린 이름도 도메인을 본다', () => {
  const ad = adCorp([rec('web01', 'web01.lab.example', { dc: 1 }), rec('web01-new', 'web01.corp.example', { laps: 1 }), rec('appserver-prod-', 'appserver-prod-web01.lab.example', { dc: 1 })]);
  assert.deepEqual(T.adStateOf('web01.corp.example', ad), { ad: 'joined', dc: false, laps: true });
  assert.deepEqual(T.adStateOf('web01.lab.example', ad), { ad: 'joined', dc: true, laps: false });
  assert.equal(T.adStateOf('appserver-prod-web01.corp.example', ad).ad, 'unknown');
  assert.deepEqual(T.adStateOf('appserver-prod-web01.lab.example', ad), { ad: 'joined', dc: true, laps: false });
});

test('H12 ②③: Linux 는 LAPS 로 제외하지 않는다 · 사람 지정(LAPS 아님 · 맞음)이 AD 값보다 먼저다', () => {
  const ad = new Map([['vc1', adCorp([rec('app07', 'app07.corp.example', { laps: 1 }), rec('smb01', 'smb01.corp.example', { dc: 1, laps: null })])]]);
  const list = { ad, vms: [vm('vc1', 1, { dns: stack('app07.corp.example', null) }), vm('vc1', 2, { guestOS: WIN, dns: stack('app07', 'corp.example') }), vm('vc1', 3, { dns: stack('smb01.corp.example', null) })], bm: [{ id: 'p1', name: 'app07', host: '10.9.0.1', vcenterId: 'vc1' }] };
  const at = (marks) => { const by = byKey(compose({ ...list, marks: new Map(marks) })); return [by['vm:vc1:vm-1'].laps, by['vm:vc1:vm-2'].laps, by['bm:p1'].laps]; };
  assert.deepEqual(at([]), [false, true, false], '옛 Windows 컴퓨터 계정이 같은 이름으로 남아 있어도 지금 Linux 인 서버는 LAPS 가 아니다');
  const smb = byKey(compose(list))['vm:vc1:vm-3']; assert.deepEqual([smb.ad, smb.adDc, smb.laps], ['joined', true, null], 'DC 표지는 그대로 · 모르는 LAPS 는 모름 그대로');
  assert.deepEqual(at([['vm:vc1:vm-2', { kind: null, laps: 0 }]]), [false, false, false], '사람이 LAPS 가 아니라고 지정했다');
  assert.deepEqual(at([['vm:vc1:vm-1', { kind: null, laps: 1 }]]), [true, true, false], '사람이 LAPS 라고 지정하면 Linux 도 따른다');
  assert.deepEqual(at([['vm:vc1:vm-2', { kind: 'windows', laps: null }]]), [false, true, false], '종류만 지정하면 AD 값 그대로');
});

/* ── H13 ─────────────────────────────────────────────────────────────── */

const EXEC = new Map([['vcA', { where: 'local' }], ['vcE', { where: 'edge', agent: 'edge-pl' }], ['vcX', { where: 'conflict', agent: 'edge-x' }], ['vcN', { where: 'none' }]]);
const VCS = [{ id: 'vcA', name: '본사' }, { id: 'vcE', name: '폴란드' }, { id: 'vcX', name: '충돌' }, { id: 'vcN', name: '미정' }];
const ex = (id, corp, o = {}) => ({ id, corp, kind: 'bm-linux', name: `phys-${id}`, host: `10.10.1.${id.length + id.charCodeAt(1)}`, port: 22, agent: '', ...o });

test('H13: 추가 대상은 그 법인의 담당이 맡는다 — 중앙이 법인 사설 주소로 직접 붙지 않는다', () => {
  const extra = [ex('xa', 'vcA'), ex('xe', 'vcE'), ex('xx', 'vcX'), ex('xn', 'vcN'), ex('xq', 'vc-gone'), ex('x0', ''), ex('xg', 'vcE', { agent: 'edge-other' }), ex('xw', 'vcE', { kind: 'bm-windows' })];
  const by = byKey(T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, extra, bm: [{ id: 'b1', name: 'reg-1', host: '10.10.2.1', vcenterId: 'vcE' }] }));
  const at = (k) => [by[k].exec, by[k].channel, by[k].noChannel];
  assert.deepEqual(at('x:xa'), ['local', 'ssh', '']);
  assert.deepEqual(at('x:xe'), ['edge:edge-pl', 'ssh', ''], '담당 엣지가 바꾼다');
  assert.deepEqual(at('x:xw'), ['edge:edge-pl', 'winrm', '']);
  assert.deepEqual(at('x:xx'), ['conflict', 'none', 'exec-conflict']); assert.deepEqual(at('x:xn'), ['none', 'none', 'exec-none']);
  assert.deepEqual(at('x:xq'), ['none', 'none', 'exec-none'], '등록부에 없는 법인 — 중앙이 대신 붙지 않는다');
  assert.deepEqual(at('x:x0'), ['local', 'ssh', ''], '법인이 없으면 지금처럼 중앙');
  assert.deepEqual(at('x:xg'), ['edge:edge-other', 'ssh', ''], '엣지 이름을 적었으면 그것이 먼저');
  assert.deepEqual(at('bm:b1'), ['local', 'ssh', ''], '서버 등록부는 그대로 — 엣지 이름이 비면 중앙이 실제로 수집하는 서버다');
});

test('H13: 담당을 따라가도 같은 서버를 두 번 바꾸지 않는다 — 같은 법인에 이미 있는 주소는 실행 위치가 달라도 중복이다', () => {
  const at = (bmO, xO) => { const by = byKey(T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, bm: [{ id: 'b1', name: 'reg-1', host: '10.10.2.1', port: 22, ...bmO }], extra: [ex('xe', 'vcE', { host: '10.10.2.1', ...xO })] })); return by['x:xe']; };
  const dup = at({ vcenterId: 'vcE' }); assert.deepEqual([dup.channel, dup.noChannel, dup.dupOf], ['none', 'duplicate-address', 'bm:b1'], '서버 등록부(중앙 수집)와 추가 대상(엣지)이 같은 서버');
  assert.equal(at({ vcenterId: 'vcA' }).channel, 'ssh', '다른 법인의 같은 사설 주소는 다른 서버다');
  assert.equal(at({ vcenterId: '' }).noChannel, 'duplicate-address', '등록부 쪽 법인을 모르면 같은 서버일 수 있다 — 예전처럼 제외한다(두 번 바꾸지 않는다 · 사유가 보인다)');
  assert.equal(at({ vcenterId: 'vcE' }, { port: 2222 }).channel, 'ssh', '포트가 다르면 다른 서비스일 수 있다');
  const same = at({ vcenterId: 'vcE', agent: 'edge-pl' }); assert.equal(same.noChannel, 'duplicate-address', '같은 엣지면 지금처럼 중복');
  assert.equal(at({ vcenterId: 'vcE' }, { agent: 'edge-pl' }).noChannel, 'duplicate-address', '엣지 이름을 한쪽에만 적었어도 법인이 같으면 같은 서버다(v3.141 반증 D-1 — 둘 다 두면 뒤의 줄이 틀린 로그인을 하고 원장이 갈린다)');
  assert.equal(at({ vcenterId: '' }, { agent: 'edge-pl', corp: '' }).channel, 'ssh', '법인을 모르면 엣지에서 본 주소와 중앙에서 본 주소가 같은 서버인지 모른다');
  const two = byKey(T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, extra: [ex('e1', 'vcE', { host: '10.10.2.1' }), ex('e2', '', { host: '10.10.2.1' }), ex('e3', 'vcA', { host: '10.10.2.1' })] }));
  assert.deepEqual(['x:e1', 'x:e2', 'x:e3'].map((k) => [two[k].exec, two[k].noChannel, two[k].dupOf || '']), [['edge:edge-pl', '', ''], ['local', 'duplicate-address', 'x:e1'], ['local', '', '']], '추가 대상끼리도 같다 — 법인이 양쪽에 다 있고 다를 때만 다른 서버');
  // 엣지가 맡은 VM 과 같은 주소의 추가 대상은 짝(같은 서버의 두 통로)으로 이어진다 — 예전에는 실행 위치가 달라 잇지 못했다
  const by = byKey(T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, vms: [vm('vcE', 1, { ipAddress: '10.10.3.1' })], extra: [ex('xe', 'vcE', { host: '10.10.3.1' })] }));
  assert.equal(by['x:xe'].twin?.key, 'vm:vcE:vm-1');
});

test('H13: 저장된 추가 대상까지 — 등록부의 담당 엣지가 실행 위치가 된다(실제 등록부 · DB)', async () => {
  clean(); setVcs([{ id: 'vcA' }, { id: 'vcE', collectMode: 'site', remoteAgent: 'edge-pl' }]);
  setSnap({ vcenters: [{ id: 'vcA', status: 'connected' }, { id: 'vcE', status: 'connected' }] });
  for (const [id, corp] of [['e1', 'vcE'], ['e2', 'vcA']]) db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, created_at) VALUES (?,?,?,?,?,?,?,?)', id, corp, 'bm-linux', id, `10.10.4.${id.slice(1)}`, 22, '', 1);
  const by = byKey((await T.loadTargets('os')).rows);
  assert.equal(by['x:e1'].exec, 'edge:edge-pl'); assert.equal(by['x:e2'].exec, 'local');
});

/* ── H14 ─────────────────────────────────────────────────────────────── */

test('H14 ①: 한 vCenter 에 데이터센터가 둘 이상이면 길 앞에 데이터센터를 붙인다 — 같은 이름의 폴더가 섞이지 않는다', () => {
  const at = (n, dc, folderPath, vc = 'vc1') => vm(vc, n, { vcDcPath: dc, folderPath });
  const rows = T.composeTargets({ kind: 'os', vcenters: [{ id: 'vc1' }, { id: 'vc2' }], execMap: new Map([['vc1', { where: 'local' }], ['vc2', { where: 'local' }]]), vms: [
    at(1, 'DC-Seoul', '/Prod/Web'), at(2, 'Asia/DC-Busan', '/Prod/Web'), at(3, 'DC-Seoul', '/'), at(4, 'Asia/DC-Busan', '/Prod'), at(5, null, null), at(6, null, '/Prod'), at(7, 'Lab%2fTest', '/Prod'),
    at(1, 'DC-One', '/Prod', 'vc2'), at(2, 'DC-One', '/', 'vc2'), at(3, null, null, 'vc2'),
  ] });
  const fp = Object.fromEntries(rows.map((r) => [r.key.slice(3), r.folderPath]));
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => fp[`vc1:vm-${n}`]), ['/DC-Seoul/Prod/Web', '/DC-Busan/Prod/Web', '/DC-Seoul', '/DC-Busan/Prod', null, null, '/Lab%2fTest/Prod'], '데이터센터를 모르는 VM 은 위치 모름 · 이름 속 빗금은 원문(%2f) 그대로');
  assert.deepEqual([1, 2, 3].map((n) => fp[`vc2:vm-${n}`]), ['/Prod', '/', null], '데이터센터가 하나인 vCenter 는 그대로');
  const pick = (p) => T.filterTargets(rows, { folder: { vcenterId: 'vc1', path: p } }).map((r) => r.key.slice(7)).sort();
  assert.deepEqual(pick('/DC-Seoul/Prod'), ['vm-1']); assert.deepEqual(pick('/DC-Busan/Prod'), ['vm-2', 'vm-4']); assert.deepEqual(pick('/DC-Seoul'), ['vm-1', 'vm-3'], '데이터센터를 고르면 그 뿌리의 VM 까지');
  assert.deepEqual(pick('/Prod'), [], '데이터센터를 가리지 않은 길로는 아무것도 고르지 않는다');
});

test('H14 ②: 최상위는 그 vCenter 전체다 — 폴더를 모르는 VM 도 들어간다(물리 서버 · 다른 vCenter 는 아니다)', () => {
  const rows = T.composeTargets({ kind: 'os', vcenters: [{ id: 'vc1' }, { id: 'vc2' }], execMap: new Map([['vc1', { where: 'local' }], ['vc2', { where: 'local' }]]),
    vms: [vm('vc1', 1, { folderPath: '/Prod' }), vm('vc1', 2, { folderPath: '/' }), vm('vc1', 3, { folderPath: null, vcDcPath: null }), vm('vc2', 4, { folderPath: '/Prod' })], bm: [{ id: 'b1', name: 'p1', host: '10.9.0.1', vcenterId: 'vc1' }] });
  const pick = (p) => T.filterTargets(rows, { folder: { vcenterId: 'vc1', path: p } }).map((r) => r.key).sort();
  assert.deepEqual(pick(''), ['vm:vc1:vm-1', 'vm:vc1:vm-2', 'vm:vc1:vm-3']);
  assert.deepEqual(pick('/Prod'), ['vm:vc1:vm-1'], '하위 폴더에는 지금처럼 폴더를 모르는 VM 을 넣지 않는다');
});

test('H14 ③: 구버전 엣지(folderPath 칸이 없고 folder 만)의 길은 서비스 인벤토리와 같은 규칙으로 만든다', () => {
  const old = (n, o) => { const v = vm('vc1', n, o); delete v.folderPath; delete v.vcDcPath; return v; };
  const list = [old(1, { folder: 'Prod/Web' }), old(2, { folder: 'vm' }), old(3, { folder: '' }), old(4, { folder: 'x', vmParentless: true }), old(5, { folder: ' Prod ' })];
  const rows = compose({ vms: [...list, vm('vc1', 6, { folderPath: null, vcDcPath: null, folder: 'Prod' })] });
  assert.deepEqual(rows.map((r) => r.folderPath), ['/Prod/Web', '/', null, null, '/Prod', null], '새 수집기의 null 은 따라가지 못했다는 답이다 — 화면용 이름으로 길을 지어내지 않는다');
  for (const [i, v] of list.entries()) { const p = vmPathOf(v); assert.equal(rows[i].folderPath, p ? p.slice(p.indexOf('|/') + 1) : null, `규칙 대조 vm-${i + 1}`); }
  assert.deepEqual(T.filterTargets(rows, { folder: { vcenterId: 'vc1', path: '/Prod' } }).map((r) => r.key), ['vm:vc1:vm-1', 'vm:vc1:vm-5']);
});

/* ── H16 · H24 ───────────────────────────────────────────────────────── */

test('H16: vCenter 가 만든 시스템 VM(vCLS)과 OME 는 대상이 아니다 — 사유를 따로 말한다', () => {
  const by = byKey(compose({ vms: [vm('vc1', 1, { name: 'vCLS-4c4c4544-0051', guestOS: 'VMware Photon OS (64-bit)' }), vm('vc1', 2, { name: 'vCLS (3)', template: true }), vm('vc1', 3, { name: 'app-vcls' })] }));
  assert.deepEqual([by['vm:vc1:vm-1'].channel, by['vm:vc1:vm-1'].noChannel], ['none', 'system-vm']);
  assert.equal(by['vm:vc1:vm-2'].noChannel, 'template', '템플릿은 지금 사유 그대로'); assert.equal(by['vm:vc1:vm-3'].channel, 'guest', '이름 가운데의 vcls 는 시스템 VM 이 아니다');
  const ir = byKey(T.composeTargets({ kind: 'idrac', execMap: LOCAL, idrac: [{ id: 'ome1', type: 'ome', host: 'https://10.9.9.1', username: 'admin' }, { id: 'i1', type: 'idrac', host: 'https://10.9.9.1', username: 'root' }, { id: 'i2', host: 'https://10.9.9.2', username: 'root', enabled: false }] }));
  assert.deepEqual([ir['idrac:ome1'].channel, ir['idrac:ome1'].noChannel], ['none', 'not-idrac']);
  assert.equal(ir['idrac:i1'].channel, 'idrac', 'OME 가 같은 주소를 먼저 차지하지 않는다'); assert.equal(ir['idrac:i2'].channel, 'idrac', '꺼 둔 iDRAC 은 지금처럼 대상이다');
});

test('H24: 실행할 곳을 못 정한 것과 주소가 없는 것을 가른다 — 네 종류 모두', () => {
  const os = byKey(T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, vms: [vm('vcX', 1), vm('vcN', 1), vm('vcA', 1)], bm: [{ id: 'b0', name: 'no-addr' }], extra: [ex('xx', 'vcX', { host: '' })] }));
  assert.deepEqual(['vm:vcX:vm-1', 'vm:vcN:vm-1', 'vm:vcA:vm-1', 'bm:b0', 'x:xx'].map((k) => os[k].noChannel), ['exec-conflict', 'exec-none', '', 'no-channel', 'no-channel']);
  const es = byKey(T.composeTargets({ kind: 'esxi', vcenters: VCS, execMap: EXEC, hosts: [{ id: 'vcX:host-1', vcenterId: 'vcX', name: 'e1' }, { id: 'vcN:host-1', vcenterId: 'vcN', name: 'e2' }, { id: 'vcA:host-1', vcenterId: 'vcA', name: 'e3' }, { id: 'vcA:odd', vcenterId: 'vcA', name: 'e4' }] }));
  assert.deepEqual(Object.values(es).map((r) => r.noChannel), ['exec-conflict', 'exec-none', '', 'no-channel']);
  const ir = byKey(T.composeTargets({ kind: 'idrac', vcenters: VCS, execMap: EXEC, idrac: [{ id: 'a', host: '10.9.1.1', vcenterId: 'vcX' }, { id: 'b', host: '10.9.1.2', vcenterId: 'vcN' }, { id: 'c', host: 'http://10.9.1.3', vcenterId: 'vcX' }, { id: 'd', host: '' }, { id: 'e', host: '10.9.1.5', vcenterId: 'vcA' }, { id: 'f', host: '', vcenterId: 'vcX' }, { id: 'g', host: 'http://10.9.1.7', vcenterId: 'vcA' }] }));
  assert.deepEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => ir[`idrac:${k}`].noChannel), ['exec-conflict', 'exec-none', 'idrac-plain-http', 'no-channel', '', 'no-channel', 'idrac-plain-http'], '주소부터 본다 — 주소가 없거나 평문이면 실행 위치를 고쳐도 소용없다');
  for (const r of [...Object.values(os), ...Object.values(es), ...Object.values(ir)]) assert.equal(r.channel === 'none', !!r.noChannel, r.key);
  for (const k of ['exec-conflict', 'exec-none', 'system-vm', 'not-idrac', 'no-channel']) { assert.ok(C.REASONS[k], `${k} 문구`); assert.equal(/`|\*\*/.test(C.REASONS[k]), false, `${k}: 화면 문구에 백틱 · 강조 표지 없음`); }
});

test('H24: MS-DOS 는 Windows 가 아니다 · vSphere 의 Linux 이름 셋을 알아본다 · 모르는 것은 모른다고 둔다', () => {
  for (const g of ['Microsoft MS-DOS', 'MS-DOS']) assert.equal(C.osFamilyOf(g), null, g);
  for (const g of ['Novell Open Enterprise Server', 'Pardus (64-bit)', 'FusionOS (64-bit)', 'Rocky Linux (64-bit)', 'Other 5.x or later Linux (64-bit)', 'VMware Photon OS (64-bit)']) assert.equal(C.osFamilyOf(g), 'linux', g);
  for (const g of ['Microsoft Windows Server 2022 (64-bit)', 'Microsoft Small Business Server 2003']) assert.equal(C.osFamilyOf(g), 'windows', g);
  for (const g of ['Oracle Solaris 11 (64-bit)', 'FreeBSD 14 or later versions (64-bit)', 'Sun Java Desktop System', 'Other (64-bit)', 'Novell NetWare 6.x', '', null]) assert.equal(C.osFamilyOf(g), null, String(g));
});

/* ── H23 · E15 ───────────────────────────────────────────────────────── */

test('H23: 읽는 상한에 닿아 덜 읽었으면 그 사실을 사유로 남긴다 — 이름을 못 읽은 것으로 적지 않는다', async () => {
  clean(); setVcs([{ id: 'vc1' }]); await link('vc1');
  const many = Array.from({ length: A.AD_MAX }, (_, i) => comp(`c${i}`)); const cap = A.AD_MAX.toLocaleString();
  const r = await sync('vc1', { ok: true, complete: false, computers: many, unreadable: 0, referrals: 0 });
  assert.deepEqual([r.ok, r.complete, r.count, r.unreadable], [true, false, A.AD_MAX, 0]);
  assert.ok(linkOf('vc1').last_reason.includes(`상한(${cap}대)`), linkOf('vc1').last_reason); assert.equal(/이름을 읽지 못한/.test(linkOf('vc1').last_reason), false);
  const full = await sync('vc1', { ok: true, complete: true, computers: many, unreadable: 0, referrals: 0 }); assert.equal(full.complete, false, '딱 상한만큼 왔으면 그 뒤가 있었는지 모른다');
  // 상한보다 더 보낸 회신(다른 판의 엣지) — 넘친 것은 '이름을 못 읽은 항목' 이 아니다. 끝까지 읽었다는 말도 믿지 않는다
  const over = await sync('vc1', { ok: true, complete: true, computers: [...many, comp('z1'), comp('z2')], unreadable: 1, referrals: 1 });
  assert.deepEqual([over.complete, over.count, over.unreadable], [false, A.AD_MAX, 1]);
  const why = linkOf('vc1').last_reason; assert.match(why, /하위 도메인 참조가 1개/); assert.match(why, /이름을 읽지 못한 항목이 1개/); assert.ok(why.includes(`상한(${cap}대)`), '겹친 사유는 모두 적는다');
});

test('E15 ①: 컴퓨터 목록이 배열이 아닌 회신은 실패다 — 앞서 저장한 목록을 지우지 않는다', async () => {
  clean(); setVcs([{ id: 'vc1' }]); await link('vc1');
  await sync('vc1', { ok: true, complete: true, computers: [comp('dc01', { dc: true }), comp('app01')], unreadable: 0, referrals: 0 });
  for (const bad of [undefined, null, {}, 'dc01', { length: 3 }]) {
    const r = await sync('vc1', { ok: true, complete: true, computers: bad, unreadable: 0, referrals: 0 });
    assert.equal(r.ok, false, String(bad)); assert.ok(r.reason); const l = linkOf('vc1');
    assert.deepEqual([l.last_ok, l.complete, l.count], [0, 0, 2]); assert.ok(l.last_reason); assert.deepEqual(names('vc1'), ['app01', 'dc01'], '앞서 읽은 목록은 그대로');
  }
});

test('E15 ②: 0대는 끝까지 읽음이 아니다 — 앞서 읽은 증거는 남고, 못 찾은 서버는 모름이다', async () => {
  clean(); setVcs([{ id: 'vc1' }, { id: 'vc2' }]); await link('vc1'); await link('vc2');
  await sync('vc1', { ok: true, complete: true, computers: [comp('dc01', { dc: true }), comp('app01', { laps: true })], unreadable: 0, referrals: 0 });
  for (const c of ['vc1', 'vc2']) { const r = await sync(c, { ok: true, complete: true, computers: [], unreadable: 0, referrals: 0 }); assert.equal(r.ok, false, `${c}: 사유가 화면에 보이는 길(실패)로`); assert.equal(r.reason, linkOf(c).last_reason); assert.equal(linkOf(c).complete, 0, c); }
  const l = linkOf('vc1'); assert.deepEqual([l.last_ok, l.complete, l.count], [0, 0, 2]); assert.match(l.last_reason, /한 대도/); assert.match(l.last_reason, /권한/); assert.match(l.last_reason, /기준 DN/); assert.match(l.last_reason, /수 있습니다/, '원인을 단정하지 않는다');
  assert.deepEqual(names('vc1'), ['app01', 'dc01'], '앞서 읽은 목록을 빈 목록으로 덮지 않는다');
  setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }, { id: 'vc2', status: 'connected' }], vms: [vm('vc1', 1, { guestOS: WIN, dns: stack('dc01', null) }), vm('vc1', 2, { guestOS: WIN, dns: stack('app01', null) }), vm('vc1', 3, { guestOS: WIN, dns: stack('new03', null) }), vm('vc2', 1, { guestOS: WIN, dns: stack('any01', null) })] });
  const by = byKey((await T.loadTargets('os')).rows); const st = (k) => [by[k].ad, by[k].adDc, by[k].laps];
  assert.deepEqual(st('vm:vc1:vm-1'), ['joined', true, false]); assert.deepEqual(st('vm:vc1:vm-2'), ['joined', false, true], 'LAPS 제외가 빠지지 않는다');
  assert.deepEqual(st('vm:vc1:vm-3'), ['unknown', null, null]); assert.deepEqual(st('vm:vc2:vm-1'), ['unknown', null, null]);
  // 읽었지만 이름을 하나도 못 알아본 목록도 같다
  const g = await sync('vc1', { ok: true, complete: true, computers: [1, { name: '회계 서버' }], unreadable: 0, referrals: 0 }); assert.equal(g.ok, false); assert.match(g.reason, /이름을 읽지 못한 항목이 2개/); assert.deepEqual(names('vc1'), ['app01', 'dc01']);
});

test('E15 ③: 기준 DN 이 도메인 루트가 아니면 목록에 있는 서버만 단정한다 — 없는 서버는 미가입이 아니라 모름', async () => {
  for (const d of ['DC=corp,DC=example', 'dc=corp , dc=example', 'DC=child,DC=corp,DC=example']) assert.equal(T.isDomainRootDn(d), true, d);
  for (const d of ['OU=Servers,DC=corp,DC=example', 'CN=Computers,DC=corp,DC=example', 'OU=A\\,DC=x,DC=corp', 'O=corp', '<GUID=0123>', '', ' ', null, undefined, 7, 'DC=corp,DC=', 'DC=a+OU=b,DC=corp', 'DC="a",DC=corp', 'DC=corp,,DC=example', 'DC', '=corp']) assert.equal(T.isDomainRootDn(d), false, String(d));
  clean(); setVcs([{ id: 'vc1' }]); await link('vc1', { baseDn: 'OU=Servers,DC=corp,DC=example' });
  const list = { ok: true, complete: true, computers: [comp('dc01', { dc: true })], unreadable: 0, referrals: 0 };
  assert.equal((await sync('vc1', list)).complete, false); assert.match(linkOf('vc1').last_reason, /기준 DN/); assert.equal(linkOf('vc1').complete, 0);
  setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }], vms: [vm('vc1', 1, { guestOS: WIN, dns: stack('dc01', null) }), vm('vc1', 2, { guestOS: WIN, dns: stack('web02', null) })] });
  const state = async () => { const by = byKey((await T.loadTargets('os')).rows); return [by['vm:vc1:vm-1'].ad, by['vm:vc1:vm-1'].adDc, by['vm:vc1:vm-2'].ad]; };
  assert.deepEqual(await state(), ['joined', true, 'unknown']);
  // 예전 판이 '끝까지 읽음' 으로 저장해 둔 목록도 같다 — 읽기는 사람이 누를 때만 돌아, 저장할 때만 고치면 다음 읽기까지 남는다
  db.run('UPDATE ad_links SET complete = 1, last_reason = ? WHERE corp = ?', '', 'vc1');
  assert.deepEqual(await state(), ['joined', true, 'unknown']); const l = (await A.listLinks())[0]; assert.equal(l.complete, false, '연결 목록도 같은 판정'); assert.match(l.lastReason, /기준 DN/);
  db.run('DELETE FROM ad_computers'); db.run('UPDATE ad_links SET count = 0, cfg = json_set(cfg, \'$.baseDn\', ?) WHERE corp = ?', 'DC=corp,DC=example', 'vc1');
  assert.deepEqual(await state(), ['unknown', null, 'unknown'], '예전 판이 0대를 끝까지 읽음으로 저장해 둔 경우'); assert.equal((await A.listLinks())[0].complete, false);
  // 예전 판이 OU 로 읽어 '끝까지 읽음' 으로 저장한 목록 — 기준 DN 만 도메인 루트로 고치고 아직 다시 읽지 않았다. 목록은 여전히 OU 의 것이다
  await link('vc1', { baseDn: 'OU=Servers,DC=corp,DC=example' }); await sync('vc1', list); db.run('UPDATE ad_links SET complete = 1, last_reason = ? WHERE corp = ?', '', 'vc1');
  await link('vc1', { baseDn: 'ou=servers, dc=corp, dc=example' }); assert.equal(linkOf('vc1').complete, 1, '글자 꼴만 다른 같은 기준은 바꾼 것이 아니다');
  await link('vc1'); assert.deepEqual(await state(), ['joined', true, 'unknown'], '다시 읽을 때까지 미가입을 말하지 않는다'); assert.match(linkOf('vc1').last_reason, /다시 읽지 않았습니다/);
  // 읽기에 실패한 뒤 기준 DN 을 고쳐도 실패 사유는 그대로 보인다(사람이 고칠 것은 그 실패다)
  await sync('vc1', { ok: false, reason: '계정 인증을 거부했습니다' }); await link('vc1', { baseDn: 'OU=Web,DC=corp,DC=example' }); assert.equal(linkOf('vc1').last_reason, '계정 인증을 거부했습니다');
  assert.ok((await sync('vc1', { ok: false, reason: 'x'.repeat(5000) })).reason.length <= 300, '사유의 길이 상한');
  // 도메인 루트에서 끝까지 읽은 목록은 지금처럼 미가입을 말한다
  await link('vc1'); assert.equal((await sync('vc1', list)).complete, true); assert.deepEqual(await state(), ['joined', true, 'unjoined']); assert.deepEqual([linkOf('vc1').last_reason, (await A.listLinks())[0].complete], ['', true]);
});

/* ── H7 · H8 · H9: 말없이 빠지는 서버 ─────────────────────────────────── */

const why = (g) => Object.fromEntries(g.corps.map((c) => [c.id, c.why]));

test('H8: 등록돼 있는데 자료가 없거나 오래된 법인을 사유와 함께 알린다 — 정상이면서 비어 있는 법인은 아니다', async () => {
  clean();
  setVcs([{ id: 'ok', name: '정상' }, { id: 'empty' }, { id: 'unreach', name: '끊긴 법인' }, { id: 'carried' }, { id: 'site-old', collectMode: 'site', remoteAgent: 'e1' }, { id: 'maint', maintenance: true }, { id: 'maint-data', maintenance: true }, { id: 'pending', collectMode: 'site', remoteAgent: 'e2' }, { id: 'fresh' }, { id: 'off', enabled: false }]);
  const st = [{ id: 'ok', status: 'connected' }, { id: 'empty', status: 'connected' }, { id: 'unreach', status: 'unreachable' }, { id: 'carried', status: 'unreachable', stale: true }, { id: 'site-old', status: 'connected', stale: true }, { id: 'maint', status: 'maintenance', maintenance: true }, { id: 'maint-data', status: 'maintenance', maintenance: true, stale: true }, { id: 'pending', status: 'pending', collectSource: 'site' }, { id: 'off', status: 'disabled' }];
  const have = ['ok', 'carried', 'site-old', 'maint-data'];
  setSnap({ vcenters: st, vms: have.map((c, i) => vm(c, i + 1)), hosts: have.slice(0, 2).map((c) => ({ id: `${c}:host-1`, vcenterId: c, name: `esx-${c}` })) });
  const r = await T.loadTargets('os');
  assert.deepEqual(why(r.gaps), { unreach: 'unreachable', carried: 'stale', 'site-old': 'stale', maint: 'maintenance', 'maint-data': 'stale', pending: 'pending', fresh: 'pending', off: 'disabled' });
  assert.deepEqual(r.gaps.corps.find((c) => c.id === 'unreach'), { id: 'unreach', name: '끊긴 법인', why: 'unreachable' });
  assert.equal(r.gaps.edgeIdrac, null); assert.equal(r.rows.length, 4, '목록은 그대로다'); assert.equal(r.vcenters.length, 10); assert.ok(r.execMap instanceof Map);
  const e = await T.loadTargets('esxi'); assert.equal(why(e.gaps)['maint-data'], 'maintenance', 'ESXi 회차는 호스트 자료로 본다'); assert.equal(why(e.gaps).carried, 'stale'); assert.equal(why(e.gaps).ok, undefined); assert.equal(e.gaps.physical, null);
  assert.deepEqual((await T.loadTargets('idrac')).gaps.corps, [], 'iDRAC 회차는 vCenter 수집과 무관하다');
});

test('H8: 포탈을 막 켰으면 초기값이라고 말한다 — 골격이 이미 아는 사유는 그대로', async () => {
  clean(); setVcs([{ id: 'a' }, { id: 'b', maintenance: true }, { id: 'c', enabled: false }, { id: 'd' }, { id: 'e' }]);
  setSnap({ initial: true, vcenters: [{ id: 'a', status: 'pending' }, { id: 'b', status: 'maintenance', maintenance: true }, { id: 'c', status: 'disabled' }, { id: 'd', status: 'unreachable' }] });
  const g0 = (await T.loadTargets('os')).gaps; assert.deepEqual(why(g0), { a: 'initial', b: 'maintenance', c: 'disabled', d: 'unreachable', e: 'initial' });
  assert.equal(g0.physical, null, 'ESXi 목록이 아직 없어 ESXi 를 받치는 서버와 물리 서버를 가르지 못한다 — 0 이 아니라 모름');
  store.snapshot = store._bootSnapshot; assert.equal(store.beforeFirstCollection(), true);   // 골격도 아직 없는 기동 직후
  assert.deepEqual(why((await T.loadTargets('os')).gaps), { a: 'initial', b: 'initial', c: 'disabled', d: 'initial', e: 'initial' });
  setSnap({});
});

/** 새 프로세스에서 loadTargets 를 부른다 — 등록부 모듈은 한 번 읽은 것을 들고 있어, 파일이 상한 상태는 새 프로세스에서만 볼 수 있다. 스냅샷은 '수집이 끝났고 비어 있음' 으로 둔다. */
function fresh(files) {
  const dir = fs.mkdtempSync(path.join(tmp, 'fresh-'));
  for (const [n, text] of Object.entries({ 'vcenters.json': JSON.stringify({ vcenters: [{ id: 'vc1', name: 'A', host: 'https://10.1.0.1' }] }), ...files })) fs.writeFileSync(path.join(dir, n), text);
  const src = `const T = await import(${JSON.stringify(new URL('../src/pwrotate/targets.js', import.meta.url).href)}); const { store } = await import(${JSON.stringify(new URL('../src/store.js', import.meta.url).href)});
    store.snapshot = { ...store.snapshot, initial: false, vcenters: [{ id: 'vc1', status: 'connected' }], vms: [], hosts: [], generatedAt: '2026-12-22T00:00:00.000Z' }; const out = {};
    for (const k of ['os', 'idrac']) { try { const r = await T.loadTargets(k); out[k] = { n: r.rows.length, physical: r.gaps.physical, edgeIdrac: r.gaps.edgeIdrac }; } catch (e) { out[k] = { status: e.status, code: e.code, msg: e.message }; } }
    console.log('OUT ' + JSON.stringify(out)); process.exit(0);`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', src], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.split('\n').find((l) => l.startsWith('OUT ')).slice(4));
}
const bmc = (id, name, o = {}) => ({ id, name, host: `https://10.8.${id.length}.${1 + (Number(id.replace(/\D/g, '')) || 0)}`, username: 'root', password: 'x-1', vcenterId: 'vc1', serviceTag: `BMT${String(id.replace(/\D/g, '')).padStart(4, '0')}`, ...o });
const setIdrac = (list) => { for (const s of Idr.loadRegistry()) Idr.removeServer(s.id); const r = list.length ? Idr.importServers(list, 'merge') : { ok: true }; assert.equal(r.ok, true, r.reason); };

test('H7: 포탈이 아는 물리 서버 가운데 서버 등록부 · 추가 대상과 이어지지 않는 수를 알린다', async () => {
  clean(); setVcs([{ id: 'vc1' }, { id: 'vc2' }, { id: 'vc3' }, { id: 'vc4' }]);
  setIdrac([bmc('i9', 'esx-or-bm', { vcenterId: 'vc3' }), bmc('i10', 'bm-carried', { vcenterId: 'vc4' }), bmc('i1', 'bm-db-01'), bmc('i2', 'BM-DB-02.corp.example'), bmc('i3', 'r740-3', { hostNames: ['bm-db-03'] }), bmc('i4', 'r740-4', { hostNames: ['10.20.0.4'] }), bmc('i5', 'bm-db-05'), bmc('i6', 'bm-db-06'), bmc('i7', 'bm-db-07', { vcenterId: 'vc2' }), bmc('i8', 'esx-back', { serviceTag: 'ESXTAG1' })]);
  for (const [name, host] of [['bm-db-01', '10.20.0.1'], ['bm-db-02', '10.20.0.2'], ['창고 서버', 'bm-db-03.corp.example'], ['x', '10.20.0.4'], ['bm-db-07', '10.20.0.7']]) {
    const r = B.saveBmServer({ name, host, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vc1' }); assert.equal(r.ok, true, r.reason);
  }
  db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, created_at) VALUES (?,?,?,?,?,?,?,?)', 'e6', 'vc1', 'bm-windows', 'bm-db-06', '10.20.0.6', 0, '', 1);
  setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }, { id: 'vc2', status: 'connected' }, { id: 'vc3', status: 'unreachable' }, { id: 'vc4', status: 'unreachable', stale: true }],
    hosts: [{ id: 'vc1:host-1', vcenterId: 'vc1', name: 'esx01.corp', serviceTag: 'ESXTAG1', connectionState: 'connected' }, { id: 'vc4:host-1', vcenterId: 'vc4', name: 'esx40.corp', connectionState: 'connected' }] });
  const { gaps, rows } = await T.loadTargets('os');
  assert.deepEqual(gaps.physical, { known: 8, missing: 3, sample: ['bm-carried', 'bm-db-05', 'bm-db-07'] }, '짧은 이름 · 전체 이름 · 운영체제 이름 · 주소로 잇고, 다른 법인의 같은 이름은 잇지 않는다 · ESXi 를 받치는 iDRAC 은 물리 서버가 아니다 · 호스트 목록을 모르는 법인(vc3)의 서버는 어느 쪽인지 몰라 세지 않고, 직전 호스트 목록이 남아 있는 법인(vc4)은 센다');
  assert.equal(rows.filter((r) => /^bm-/.test(r.kind)).length, 6);
  // 추가 대상에 넣으면 곧바로 줄어든다(함대 목록의 캐시와 무관하다)
  db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, created_at) VALUES (?,?,?,?,?,?,?,?)', 'e5', 'vc1', 'bm-linux', 'bm-db-05', '10.20.0.5', 22, '', 1);
  db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, created_at) VALUES (?,?,?,?,?,?,?,?)', 'e7', 'vc1', 'bm-linux', 'bm-carried', '10.20.0.40', 22, '', 1);   // 다른 법인의 같은 이름
  assert.deepEqual((await T.loadTargets('os')).gaps.physical, { known: 8, missing: 2, sample: ['bm-carried', 'bm-db-07'] });
  for (const k of ['esxi', 'idrac']) assert.equal((await T.loadTargets(k)).gaps.physical, null, k);
  // 등록된 수집 서버(엣지)가 아직 목록을 보내지 않았다 — 아는 만큼만 센 것이라고 표시한다(vc3 처럼 호스트 목록을 모르는 법인은 corps 에 나오므로 이 표시에 넣지 않는다)
  wr('collectors.json', { collectors: [{ id: 'col-e', name: 'edge-e', url: 'https://10.7.0.1:4001', token: 't-1', enabled: true }] });
  setSnap({ ...store.snapshot, generatedAt: undefined }); const part = (await T.loadTargets('os')).gaps.physical;
  assert.deepEqual([part.missing, part.partial], [2, true]);
});

test('H7: 물리 서버 대조 — 호스트 목록을 아는 법인만 센다 · 엣지 · OME 가 준 행은 서비스 태그로 운영체제 이름을 찾는다(순수)', () => {
  const row = (name, o = {}) => ({ serverId: name, name, serviceTag: '', source: 'idrac', vcenterId: 'vc1', ...o });
  const namesOf = T.fleetNamesOf({
    registry: [{ id: 'i1', name: 'idrac-1', hostNames: ['os-1'] }, { id: 'ome1', type: 'ome', name: 'os-ome', serviceTag: 'OMET001' }],
    remote: [{ collectorId: 'col-e', id: 'r1', name: 'idrac-r1', hostNames: ['10.20.0.9'], serviceTag: 'RRRR001' }, { collectorId: 'col-e', id: 'r2', name: 'idrac-r2', hostNames: ['os-oem'], serviceTag: 'To Be Filled By O.E.M.' }],
  });
  assert.deepEqual(namesOf(row('i1')), ['idrac-1', 'os-1']); assert.deepEqual(namesOf(row('x', { serverId: 'remote:col-e:r1' })), ['idrac-r1', '10.20.0.9']);
  assert.deepEqual(namesOf(row('x', { serverId: 'edge:edge-e:rrrr001', serviceTag: 'rrrr001' })), ['idrac-r1', '10.20.0.9'], '엣지가 올린 물리 서버 행 — id 가 달라도 서비스 태그로');
  assert.deepEqual([row('x', { serverId: 'ome1' }), row('x', { serviceTag: 'OMET001' }), row('x', { serviceTag: 'To Be Filled By O.E.M.' }), row('x')].map(namesOf), [[], [], [], []], 'OME 관리 서버 · 여러 장비가 같이 쓰는 자리표시 태그 · 모르는 행은 다른 이름이 없다');
  const g = (o) => T.physicalGapsOf({ registered: [{ vcenterId: 'vc1', name: 'a', host: '10.20.0.9' }], namesOf, hostsKnown: new Set(['vc1']), ...o });
  assert.deepEqual(g({ fleet: [row('f', { vcenterId: '' }), row('a'), row('b'), row('c', { serverId: 'remote:col-e:r1' }), row('d', { vcenterId: 'vc9' }), row('e', { vcenterId: 'vc9', source: 'edge' })] }),
    { known: 5, missing: 3, sample: ['b', 'e', 'f'] }, 'd: 호스트 목록을 모르는 법인 — 세지 않는다 · e: 엣지가 물리 서버로 확정했다 · f: 법인이 없다');
  assert.deepEqual(g({ fleet: [row('a')], partial: true }), { known: 1, missing: 0, sample: [], partial: true }, '일부만 읽었으면 0 이어도 ‘빠진 것 없음’ 이 아니다');
});

test('서버 등록부(bm-storage.json)를 못 읽었으면 목록을 만들지 않는다 — 물리 서버가 말없이 빠진 목록으로 답하지 않는다', () => {
  const bad = fresh({ 'bm-storage.json': '{"servers":[{"id":"b1","name":"db' }).os; assert.deepEqual([bad.status, bad.code], [503, 'registryUnreadable'], JSON.stringify(bad)); assert.match(bad.msg, /서버 등록부/);
  assert.equal(fresh({ 'bm-storage.json': JSON.stringify({ servers: [{ id: 'b1', name: 'db-01', host: '10.9.0.1', port: 22, username: 'root', addrOnly: true, mounts: ['/'], enabled: true, vcenterId: 'vc1' }], settings: {} }) }).os.n, 1);
  const none = fresh({}); assert.equal(none.os.n, 0, '등록부가 아직 없는 설치'); assert.deepEqual([none.os.physical, none.idrac.edgeIdrac], [{ known: 0, missing: 0, sample: [] }, { count: 0 }]);
});

test('H7 · H9: 등록부를 못 읽었으면 센 수가 아니라 null 이다 — 대상 목록은 그대로 나온다', () => {
  const idrac = fresh({ 'idrac.json': '{"servers":[{"id":"i1","na' }).os; assert.deepEqual([idrac.n, idrac.physical], [0, null], JSON.stringify(idrac));
  const col = fresh({ 'collectors.json': '{"collectors":[{"id":"c1","na' }).idrac; assert.deepEqual([col.n, col.edgeIdrac], [0, null], JSON.stringify(col));
});

test('H7: 물리 서버 목록을 만들지 못하면 0 이 아니라 null 이다 — 대상 목록은 그대로 나온다 · 이름은 스무 대까지', async () => {
  clean(); setVcs([{ id: 'vc1' }]); setIdrac(Array.from({ length: 25 }, (_, i) => bmc(`i${i + 1}`, `bm-${String(i + 1).padStart(2, '0')}`)));
  setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }], vms: [vm('vc1', 1)] });
  const p = (await T.loadTargets('os')).gaps.physical; assert.deepEqual([p.known, p.missing, p.sample.length, p.sample[0], p.sample[19]], [25, 25, 20, 'bm-01', 'bm-20']);
  setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }], vms: [vm('vc1', 1)], hosts: [{ vcenterId: 'vc1', get powerWatts() { throw new Error('읽기 실패'); } }] });
  const r = await T.loadTargets('os'); assert.equal(r.gaps.physical, null); assert.equal(r.rows.length, 1);
  setIdrac([]);
});

test('H9: 엣지만 아는 iDRAC 의 수를 알린다 — 아직 받지 못한 것은 0 이 아니다', async () => {
  clean(); setVcs([{ id: 'vc1' }, { id: 'vcE', collectMode: 'site', remoteAgent: 'edge-e' }]); setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }, { id: 'vcE', status: 'connected' }] });
  setIdrac([bmc('i1', 'r740-1', { host: 'https://10.8.0.1', serviceTag: 'AAAA001' }), bmc('i2', 'r740-2', { host: 'https://10.8.0.2:443', serviceTag: '', vcenterId: '' })]);
  const n = async () => (await T.loadTargets('idrac')).gaps.edgeIdrac;
  assert.deepEqual(await n(), { count: 0 }, '수집 서버가 하나도 없으면 엣지만 아는 것도 없다');
  wr('collectors.json', { collectors: [{ id: 'col-e', name: 'edge-e', url: 'https://10.7.0.1:4001', token: 't-1', enabled: true }] });
  assert.equal(await n(), null, '등록된 수집 서버가 있는데 아직 한 곳도 보내지 않았다 — 모름');
  const r = (id, o) => ({ id, name: id, type: 'idrac', vcenterId: 'vcE', ...o });
  RI.setCollectorServers('col-e', 'E', RI.sanitizeRemoteServers([
    r('e1', { host: 'https://10.20.0.1', serviceTag: 'EEEE001' }), r('e2', { host: 'https://10.20.0.2', serviceTag: 'EEEE002' }), r('e2-again', { host: 'https://10.20.0.2', serviceTag: 'EEEE002' }),
    r('same-tag', { host: 'https://10.20.0.3', serviceTag: 'aaaa001', vcenterId: '' }),       // 중앙 등록부에 있는 장비(서비스 태그)
    r('same-addr', { host: 'https://10.8.0.2', serviceTag: '' }),                              // 중앙 등록부에 있는 장비(주소 · 중앙 쪽 법인이 비어 있다)
    r('other-corp', { host: 'https://10.8.0.1', serviceTag: '' }),                             // 같은 사설 주소의 다른 법인 장비
    r('ome', { host: 'https://10.20.0.9', type: 'ome' }),
  ]).servers);
  assert.deepEqual(await n(), { count: 3 }, 'e1 · e2 · other-corp');
  // 다른 수집 서버는 아직(또는 꺼 두어) 보내지 않았다 — 받은 만큼만 센 것이라고 표시한다
  for (const enabled of [true, false]) {
    wr('collectors.json', { collectors: [{ id: 'col-e', name: 'edge-e', url: 'https://10.7.0.1:4001', token: 't-1', enabled: true }, { id: 'col-f', name: 'edge-f', url: 'https://10.7.0.2:4001', token: 't-2', enabled }] });
    assert.deepEqual(await n(), { count: 3, partial: true }, `둘째 수집 서버 enabled=${enabled}`);
  }
  assert.deepEqual(T.edgeIdracGapsOf({ remote: [{ host: 'https://10.8.0.5', vcenterId: 'vcE' }], central: [{ type: 'ome', host: 'https://10.8.0.5', vcenterId: 'vcE' }] }), { count: 1 }, '중앙의 OME 관리 서버는 그 iDRAC 이 아니다');
  assert.equal((await T.loadTargets('os')).gaps.edgeIdrac, null); assert.equal((await T.loadTargets('idrac')).rows.length, 2, '목록은 중앙 등록부 그대로');
  RI.clearCollectorServers('col-e'); setIdrac([]);
});

/* ── 성능 ─────────────────────────────────────────────────────────────── */

/** db.all 을 잠깐 바꿔 부른 문장을 적는다(원래 함수로 되돌린다). */
async function spy(fn, onAll = null) {
  const orig = db.all; const sqls = [];
  db.all = (sql, ...a) => { sqls.push(sql); const r = orig(sql, ...a); onAll?.(sql, a); return r; };
  try { return { r: await fn(), sqls }; } finally { db.all = orig; }
}

test('AD 표는 OS 회차만 읽는다 — 법인 이름만 필요한 조회가 컴퓨터 목록 전체를 읽지 않는다', async () => {
  clean(); setVcs([{ id: 'vc1' }]); await link('vc1'); await sync('vc1', { ok: true, complete: true, computers: [comp('a1')], unreadable: 0, referrals: 0 }); setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }] });
  for (const k of ['esxi', 'idrac']) assert.deepEqual((await spy(() => T.loadTargets(k))).sqls.filter((q) => /ad_computers|ad_links/.test(q)), [], k);
  const os1 = (await spy(() => T.loadTargets('os'))).sqls.filter((q) => /ad_computers/.test(q)); assert.ok(os1.length); for (const q of os1) assert.match(q, /WHERE corp = \?/, '법인 하나씩 읽는다');
});

test('AD 목록은 법인 사이에서 양보하고, 읽는 사이에 바뀐 법인의 표지와 목록을 섞지 않는다', async () => {
  clean(); const ids = ['c1', 'c2', 'c3', 'c4', 'c5']; setVcs(ids.map((id) => ({ id }))); for (const id of ids) { await link(id); await sync(id, { ok: true, complete: true, computers: [comp('web01', { dc: true })], unreadable: 0, referrals: 0 }); }
  setSnap({ vcenters: ids.map((id) => ({ id, status: 'connected' })), vms: ids.map((id) => vm(id, 1, { guestOS: WIN, dns: stack('web01', null) })) });
  const busy = () => { const t = performance.now(); while (performance.now() - t < 25); };   // 한 법인을 읽는 데 양보 간격(15ms)보다 오래 걸린 것으로 만든다 — 기계 속도와 무관하게
  const w0 = _turnStats().wakes; let changed = false;
  const { r } = await spy(() => T.loadTargets('os'), (sql) => {
    if (!/ad_computers/.test(sql)) return; busy();
    if (!changed) { changed = true; setImmediate(() => db.tx(() => { db.run("UPDATE ad_computers SET name = 'other01', dns = '' WHERE corp = 'c5'"); db.run("UPDATE ad_links SET complete = 0 WHERE corp = 'c5'"); })); }   // 첫 법인을 읽은 뒤 다른 법인의 읽기 결과가 바뀐다(덜 읽은 새 목록)
  });
  assert.ok(_turnStats().wakes - w0 >= ids.length - 1, '법인마다 다른 요청에 차례를 넘겼다');
  const by = byKey(r.rows); assert.equal(by['vm:c1:vm-1'].ad, 'joined');
  assert.equal(by['vm:c5:vm-1'].ad, 'unknown', "옛 '끝까지 읽음' 표지와 덜 읽은 새 목록을 섞으면 '미가입 · DC 아님' 이 된다");
});

test('조립은 법인의 데이터센터를 법인마다 한 번만 묻는다 — 등록부 모듈은 물을 때마다 파일을 확인한다', () => {
  const asked = []; const vms = Array.from({ length: 40 }, (_, i) => vm(i % 2 ? 'vcA' : 'vcE', i + 1));
  const rows = T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, vms, extra: [ex('x0', '')], dcOf: (id) => { asked.push(id); return id === 'vcA' ? 'dc-seoul' : ''; } });
  assert.deepEqual(asked.sort(), ['vcA', 'vcE'], '법인이 없는 서버는 묻지 않는다');
  assert.deepEqual([...new Set(rows.map((r) => `${r.corp}=${r.datacenterId}`))].sort(), ['=', 'vcA=dc-seoul', 'vcE=']);
});

test('조립 앞뒤에서도 차례를 넘긴다 — 등록부 읽기 · 조립 · 물리 서버 대조가 한 덩어리로 포탈을 막지 않는다', async () => {
  clean(); setVcs([{ id: 'vc1' }]); const busy = () => { const t = performance.now(); while (performance.now() - t < 25); };
  const run = async () => {
    const order = []; const gap = (n) => { busy(); setImmediate(() => order.push(n)); }; let seen = false;
    const slow = { ...vm('vc1', 1), get name() { if (!seen) { seen = true; order.push('조립'); gap('틈2'); } return 'srv-1'; } };
    setSnap({ vcenters: [{ id: 'vc1', status: 'connected' }], vms: [slow], hosts: [{ id: 'vc1:host-1', vcenterId: 'vc1', name: 'esx1', get powerWatts() { if (!order.includes('대조')) order.push('대조'); return null; } }] });
    await spy(() => T.loadTargets('os'), (sql) => { if (/FROM marks/.test(sql)) gap('틈1'); });
    return order;
  };
  await run();   // 모듈을 한 번 불러 둔다(처음 부르는 import 는 그 자체로 차례를 넘긴다)
  assert.deepEqual(await run(), ['틈1', '조립', '틈2', '대조']);
});

/* ══ AD 주소 · 화면이 기다리는 시간 ══ */

test('AD 주소 — 0 을 채운 IP · 칸이 빠진 IP 는 받지 않는다(프로그램마다 다른 주소로 읽어 읽기 계정의 비밀번호가 다른 서버로 간다) · 이름과 온전한 네 칸은 그대로다', async () => {
  const at = (host) => A.normalizeLink({ ...LINK, url: `ldaps://${host}` });
  for (const h of ['010.0.0.5', '10.0.0.05:636', '10.1.5', '10.0.5/', '0x0a.0.0.5']) { const r = at(h); assert.equal(r.ok, false, h); assert.match(r.reason, /IP 표기가 모호합니다/, h); }
  for (const h of ['10.0.0.5', '10.0.0.5:636', '10.0.0.5/', 'dc01.corp.example', 'dc-10.corp.example:636']) assert.equal(at(h).ok, true, h);
  // 저장도 같은 판정을 거친다 — 이미 저장한 연결은 그대로 둔다(고쳐 저장할 때 걸린다)
  await assert.rejects(A.saveLink('vc-zero', { ...LINK, url: 'ldaps://010.0.0.5', password: AD_PW }), (e) => e.status === 400 && /IP 표기가 모호합니다/.test(e.message));
});

test('‘지금 읽기’ — 화면이 기다리는 시간은 중앙이 엣지를 기다리는 세 시한(인출 · 시작 확인 · 회신)을 더한 것보다 길다(예전에는 화면이 180초에 먼저 포기해 읽히고 있는데 실패로 보였다)', async () => {
  const E = await import('../src/pwrotate/edgeOps.js'); const { AD_WAIT_MS } = await import('../../web/src/views/tools/pwrotate/pwTabsText.js');
  const worst = E.PICKUP_MS + E.START_MS + E.resultMs('ad', 1, 4); assert.ok(worst > 180_000, '기본 시한으로는 모자란다'); assert.ok(AD_WAIT_MS > worst, `${AD_WAIT_MS} > ${worst}`);
});

// v3.116 — 비밀번호 일괄 변경 점검 확정분(그룹 C: 대상 목록 · AD · iDRAC · 게스트 통로 · 정제 · 엣지 워커)의 회귀 시험.
//   서버 · 장비에 접속하지 않는다(가짜 fetch · 가짜 게스트 API · 가짜 LDAP).
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt116c-'));
process.env.CONFIG_DIR = tmp;
delete process.env.DATA_SOURCE;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));

const T = await import('../src/pwrotate/targets.js');
const SE = await import('../src/pwrotate/storeEntry.js');
const AD = await import('../src/pwrotate/ad.js');
const Z = await import('../src/pwrotate/sanitize.js');
const { createIdracChannel, isPlainHttp } = await import('../src/pwrotate/chIdrac.js');
const { createGuestChannel } = await import('../src/pwrotate/chGuest.js');
const { runTarget } = await import('../src/pwrotate/engine.js');
const W = await import('../src/agent/pwrotateWorker.js');
const { pwDb } = await import('../src/pwrotate/db.js');

const FP = 'AAAAAAAAAAAAAAAAAAAAAA';
const execMap = new Map([['vc1', { where: 'local' }]]);

/* ── C2 · C8: iDRAC 주소 ─────────────────────────────────────────────── */

test('C2: http:// 로 등록된 iDRAC 은 통로 없음(idrac-plain-http) — 대상 목록이 먼저 거른다', () => {
  const rows = T.composeTargets({ kind: 'idrac', execMap, idrac: [{ id: 'a', host: 'http://10.9.9.1' }, { id: 'b', host: 'HTTP://10.9.9.2' }, { id: 'c', host: 'https://10.9.9.3' }, { id: 'd', host: '10.9.9.4' }] });
  const by = Object.fromEntries(rows.map((r) => [r.key, [r.channel, r.noChannel]]));
  assert.deepEqual(by['idrac:a'], ['none', 'idrac-plain-http']);
  assert.deepEqual(by['idrac:b'], ['none', 'idrac-plain-http']);
  assert.deepEqual(by['idrac:c'], ['idrac', '']);
  assert.deepEqual(by['idrac:d'], ['idrac', ''], '스킴 없는 등록값은 https 다');
});

test('C2: iDRAC 통로는 http 대상에 아무것도 보내지 않는다(후보 값 · 새 값 모두)', async () => {
  const seen = [];
  const fake = async (url, o) => { seen.push(`${o.method} ${url}`); const j = /Accounts$/.test(url) ? { Members: [{ '@odata.id': '/redfish/v1/AccountService/Accounts/2' }] } : { UserName: 'root', Enabled: true }; return { status: 200, json: async () => j, headers: { get: () => '' } }; };
  const tgt = (host) => ({ key: 'idrac:x', family: 'device', host, tries: [{ account: 'root', fp: FP, value: 'cand-1' }], want: { extra: [] }, plan: { root: 'next-1' }, opts: {} });
  const r = await runTarget(createIdracChannel({ _fetch: fake }), tgt('http://10.9.9.9'), 'change', {});
  assert.equal(seen.length, 0, '요청이 하나도 나가지 않는다');
  assert.equal(r.state, 'unreachable'); assert.deepEqual(r.attempts, [], '시도 기록도 없다(넣지 않았다)');
  assert.equal(await createIdracChannel({ _fetch: fake }).validate(tgt('http://10.9.9.9'), 'root', 'x', {}).then((r) => [r.login, r.sent].join()), 'error,false');
  assert.equal(seen.length, 0);
  assert.equal(isPlainHttp({ host: 'HTTP://h' }), true); assert.equal(isPlainHttp({ host: 'h' }), false); assert.equal(isPlainHttp({ host: 'https://h' }), false);
  // 대조군 — https 는 예전 그대로 돈다
  const ok = await runTarget(createIdracChannel({ _fetch: fake }), tgt('https://10.9.9.9'), 'change', {});
  assert.equal(ok.state, 'changed'); assert.ok(seen.length >= 3 && seen.every((u) => / https:\/\//.test(u)));
});

test('C8: iDRAC 중복 주소는 주소 + 포트로 본다(스킴 · 기본 포트 · 끝 빗금이 달라도 같은 장비)', () => {
  const rows = T.composeTargets({ kind: 'idrac', execMap, idrac: [
    { id: '1', host: 'https://10.9.9.9' }, { id: '2', host: 'https://10.9.9.9:443' }, { id: '3', host: '10.9.9.9' }, { id: '4', host: 'https://10.9.9.9/' },
    { id: '5', host: 'https://10.9.9.9:8443' }, { id: '6', host: 'https://IDRAC-A.corp.local' }, { id: '7', host: 'idrac-a.corp.local:443' },
  ] });
  const by = Object.fromEntries(rows.map((r) => [r.key, r.noChannel || 'target']));
  assert.deepEqual(by, { 'idrac:1': 'target', 'idrac:2': 'duplicate-address', 'idrac:3': 'duplicate-address', 'idrac:4': 'duplicate-address', 'idrac:5': 'target', 'idrac:6': 'target', 'idrac:7': 'duplicate-address' });
  assert.equal(rows.find((r) => r.key === 'idrac:2').dupOf, 'idrac:1');
  assert.deepEqual(SE.idracAddr('https://10.9.9.9'), { addr: '10.9.9.9', port: 443, plain: false });
  assert.deepEqual(SE.idracAddr('http://10.9.9.9'), { addr: '10.9.9.9', port: 80, plain: true });
  assert.equal(SE.idracAddr(''), null);
});

/* ── C3: 게스트 통로 ─────────────────────────────────────────────────── */

test('C3: 게스트 통로 — 로그인 계정이 아닌 계정의 인증 거부는 검증 대기다(확인 필요로 멈추지 않는다)', async () => {
  const pw = { opsadmin: 'old-ops', Administrator: 'old-adm' };
  const authErr = () => Object.assign(new Error('InvalidGuestLogin'), { guestAuth: true });
  const api = {
    guestManagerRefs: async () => null,
    // Administrator 는 '사용 중지' — 맞는 값이어도 게스트 인증이 거부된다
    validateGuestCreds: async (c, m, cr) => { if (cr.username === 'Administrator' || pw[cr.username] !== cr.password) throw authErr(); },
    startGuestScript: async (c, m, cr, script, o) => {
      const ps1 = o.files.find((f) => /\.ps1$/.test(f.path)); const inF = o.files.find((f) => /\.in$/.test(f.path));
      if (/PWR session=/.test(ps1.content)) api._out = ['PWR user=opsadmin', 'PWR session=local', 'PWR admin=1', 'PWR ptype=ServerNT', 'PWR domain=0', 'PWR acct=opsadmin local', 'PWR acct=Administrator local', 'PWR end'].join('\r\n');
      else { const acct = /WinNT:\/\/\.\/([^,]+),user/.exec(ps1.content)[1]; pw[acct] = inF.content.split('\r\n')[1]; api._out = 'PWR change=ok\r\nPWR end\r\n'; }
      return { pid: 1, outFile: 'o', errFile: 'e', uploaded: o.files.map((f) => f.path) };
    },
    guestProcessState: async (c, m, cr) => { if (pw[cr.username] !== cr.password) throw authErr(); return { ended: true, exitCode: 0 }; },
    readGuestText: async (c, m, cr, f) => ({ text: f === 'o' ? api._out : '' }),
    deleteGuestFiles: async () => {},
  };
  const ch = createGuestChannel({ clientFor: async () => ({ c: {}, dlHostsOf: () => [] }), _api: api, pollMs: 1 });
  const t = { key: 'vm:1', family: 'windows', moref: 'vm-1', vcenterId: 'vc1', tries: [{ account: 'opsadmin', fp: FP, value: 'old-ops' }], want: { extra: ['Administrator'] }, plan: { opsadmin: 'new-ops', Administrator: 'new-adm' }, opts: { winMode: 'reset', revert: true } };
  const r = await runTarget(ch, t, 'change', {});
  const adm = r.accounts.find((a) => a.account === 'Administrator');
  assert.equal(adm.state, 'verify-pending', '거부를 값이 틀림으로 단정하지 않는다');
  assert.notEqual(r.state, 'check');
  assert.equal(pw.Administrator, 'new-adm');
  assert.deepEqual(await ch.validate(t, 'Administrator', 'whatever', {}), { login: 'unknown', sent: true });
  assert.deepEqual(await ch.validate(t, 'opsadmin', 'old-ops', {}), { login: 'ok', sent: true }, '맞음은 그대로 단정한다');
  // 로그인 계정 자신의 거부(open)는 여전히 거부다 — 기존 값 찾기 · 자기 검증의 판정은 바뀌지 않았다
  assert.equal((await ch.open(t, 'opsadmin', 'wrong', {})).login, 'reject');
});

/* ── C4: AD 가입 판정 ────────────────────────────────────────────────── */

test('C4: 대조할 이름을 모르는 서버는 미가입으로 단정하지 않는다', () => {
  const hit = { dc: 0, laps: 1, disabled: 0 };
  const ad = new Map([['vc1', { complete: true, names: new Map([['db01', hit]]), dns: new Map() }]]);
  const rows = T.composeTargets({ kind: 'os', vcenters: [{ id: 'vc1', name: 'A' }], execMap, ad,
    bm: [
      { id: 'noname', host: '10.1.1.5', vcenterId: 'vc1', os: 'windows' },
      { id: 'ipname', name: '10.1.1.6', host: '10.1.1.6', vcenterId: 'vc1', os: 'windows' },
      { id: 'label', name: 'DB 서버 1호(db01)', host: '10.1.1.7', vcenterId: 'vc1', os: 'windows' },
      { id: 'real', name: 'web01', host: '10.1.1.8', vcenterId: 'vc1', os: 'windows' },
      { id: 'fqdn', name: 'DB01.corp.local', host: '10.1.1.9', vcenterId: 'vc1', os: 'windows' },
    ],
    vms: [
      { id: 'vc1:vm-1', vcenterId: 'vc1', name: 'PRD-DB (운영)', guestOS: 'Microsoft Windows Server 2019', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' },
      { id: 'vc1:vm-2', vcenterId: 'vc1', name: 'app07', guestOS: 'Microsoft Windows Server 2019', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' },
      { id: 'vc1:vm-3', vcenterId: 'vc1', name: 'x', guestHostName: 'app08', guestOS: 'Microsoft Windows Server 2019', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' },
      { id: 'vc1:vm-4', vcenterId: 'vc1', name: 'db01', guestOS: 'Microsoft Windows Server 2019', powerState: 'POWERED_ON', toolsStatus: 'RUNNING' },
    ] });
  const by = Object.fromEntries(rows.map((r) => [r.key, [r.ad, r.adDc, r.laps]]));
  for (const k of ['bm:noname', 'bm:ipname', 'bm:label', 'vm:vc1:vm-1']) assert.deepEqual(by[k], ['unknown', null, null], k);
  assert.deepEqual(by['vm:vc1:vm-2'], ['unknown', null, null], 'VM 표시 이름으로 내려간 이름은 못 찾아도 미가입이 아니다');
  assert.deepEqual(by['vm:vc1:vm-4'], ['joined', false, true], '표시 이름이어도 목록에서 찾았으면 가입');
  assert.deepEqual(by['vm:vc1:vm-3'], ['unjoined', false, false], '게스트가 답한 이름이 목록에 없으면 미가입');
  assert.deepEqual(by['bm:real'], ['unjoined', false, false], '호스트 이름 꼴 등록 이름이 목록에 없으면 미가입(예전 그대로)');
  assert.deepEqual(by['bm:fqdn'], ['joined', false, true]);
  assert.deepEqual(T.filterTargets(rows, { ad: 'unjoined' }).map((r) => r.key).sort(), ['bm:real', 'vm:vc1:vm-3']);
  // 끝까지 못 읽은 목록은 예전 그대로 모름
  assert.equal(T.adStateOf('web01', { complete: false, names: new Map() }).ad, 'unknown');
});

test('C4: dNSHostName · 15자에서 잘린 이름으로도 찾는다', () => {
  const row = { dc: 0, laps: null };
  const adDns = { complete: true, names: new Map([['very-long-hostn', row]]), dns: new Map([['very-long-hostname-01.corp.local', row], ['very-long-hostname-01', row]]) };
  assert.equal(T.adStateOf('very-long-hostname-01', adDns).ad, 'joined');
  assert.equal(T.adStateOf('very-long-hostname-01.corp.local', adDns).ad, 'joined');
  const adCut = { complete: true, names: new Map([['very-long-hostn', row]]) };   // dns 칸이 빈 목록(옛 자료) — 15자 앞머리로
  assert.deepEqual(T.adStateOf('very-long-hostname-01', adCut), { ad: 'joined', dc: false, laps: null });
  assert.equal(T.adStateOf('other-long-hostname-01', adCut).ad, 'unjoined');
  const onlyDns = { complete: true, names: new Map([['sv-a', row]]), dns: new Map([['realname.corp.local', row], ['realname', row]]) };
  assert.equal(T.adStateOf('realname', onlyDns).ad, 'joined');
});

/* ── C6 · C9 · C10 · RODC: AD 조회 ───────────────────────────────────── */

test('C6: LAPS 속성이 안 보이면 모름(null) — 없음(false)은 목록에서 한 대라도 보였을 때만', () => {
  assert.equal(AD.computerOf({ name: ['SRV01'], userAccountControl: ['4096'] }).laps, null);
  assert.equal(AD.computerOf({ name: ['SRV01'], 'msLAPS-PasswordExpirationTime': ['133'] }).laps, true);
  assert.equal(AD.computerOf({ name: ['SRV01'], 'ms-Mcs-AdmPwdExpirationTime': ['133'] }).laps, true);
  assert.deepEqual(AD.lapsResolved([{ name: 'a', laps: null }, { name: 'b', laps: 0 }]).map((c) => c.laps), [null, null], '한 대도 안 보였으면(옛 판 엣지의 false 포함) 전부 모름');
  assert.deepEqual(AD.lapsResolved([{ name: 'a', laps: null }, { name: 'b', laps: 1 }, { name: 'c', laps: 0 }]).map((c) => c.laps), [0, 1, 0]);
});

test('RODC(uac 0x4000000)도 도메인 컨트롤러다', () => {
  assert.equal(AD.computerOf({ name: ['RODC1'], userAccountControl: ['83890176'] }).dc, true);
  assert.equal(AD.computerOf({ name: ['DC1'], userAccountControl: ['532480'] }).dc, true);
  assert.equal(AD.computerOf({ name: ['SRV'], userAccountControl: ['4096'] }).dc, false);
  assert.equal(AD.computerOf({ name: ['SRV'] }).dc, null);
});

function fakeLdap({ refs = [], onCreate = () => {} } = {}) {
  return { createClient(o) {
    onCreate(o);
    const c = new EventEmitter(); setImmediate(() => c.emit('connect'));
    c.bind = (dn, pw, cb) => cb(null);
    c.search = (base, opts, cb) => { const res = new EventEmitter(); cb(null, res); setImmediate(() => {
      res.emit('searchEntry', { pojo: { attributes: [{ type: 'name', values: ['SRV01'] }] } });
      for (const u of refs) res.emit('searchReference', { uris: [u] });
      res.emit('end', { status: 0 });
    }); };
    c.unbind = (cb) => cb?.(); c.destroy = () => {}; return c;
  } };
}
const cfgOf = (url) => ({ url, baseDn: 'DC=corp,DC=example', bindDn: 'cn=reader' });

test('C9: AD 조회 함수 · 엣지 워커는 ldaps:// 가 아니면 접속하지 않는다', async () => {
  let made = 0;
  const ldap = fakeLdap({ onCreate: () => { made += 1; } });
  for (const url of ['ldap://10.1.1.1', 'LDAP://10.1.1.1', 'http://10.1.1.1', '', ' ldaps://10.1.1.1']) {
    const r = await AD.fetchComputers(cfgOf(url), 'x', { _ldap: ldap });
    assert.equal(r.ok, false, url); assert.match(r.reason, /ldaps/);
  }
  assert.equal(made, 0, 'LDAP 클라이언트를 만들지도 않는다');
  const ok = await AD.fetchComputers(cfgOf('ldaps://10.1.1.1'), 'x', { _ldap: ldap });
  assert.equal(ok.ok, true); assert.equal(made, 1);
  // 엣지 워커 — 조회 함수를 부르기 전에 거절한다(시험 대체 함수가 불리지 않는다)
  let called = 0;
  const job = (url) => ({ id: 'j', kind: 'ad', ttlMs: 5000, args: { cfg: cfgOf(url) }, secretArgs: { password: 'x' } });
  const bad = await W.runPwRotateJob(job('ldap://10.1.1.1'), { _fetchComputers: async () => { called += 1; return { ok: true }; } });
  assert.equal(bad.ok, false); assert.equal(called, 0); assert.equal(bad.notStarted, undefined);
  const good = await W.runPwRotateJob(job('ldaps://10.1.1.1'), { _fetchComputers: async () => { called += 1; return { ok: true, complete: true, computers: [] }; } });
  assert.equal(good.ok, true); assert.equal(called, 1);
});

test('C10: 하위 도메인 참조를 받으면 끝까지 읽음이 아니다(DNS 영역 · 구성 파티션 참조는 세지 않는다)', async () => {
  const noise = ['ldaps://corp.example/DC=DomainDnsZones,DC=corp,DC=example', 'ldaps://corp.example/DC=ForestDnsZones,DC=corp,DC=example', 'ldaps://corp.example/CN=Configuration,DC=corp,DC=example'];
  const a = await AD.fetchComputers(cfgOf('ldaps://10.1.1.1'), 'x', { _ldap: fakeLdap({ refs: noise }) });
  assert.equal(a.complete, true); assert.equal(a.referrals, 0);
  const b = await AD.fetchComputers(cfgOf('ldaps://10.1.1.1'), 'x', { _ldap: fakeLdap({ refs: [...noise, 'ldaps://child.corp.example/DC=child,DC=corp,DC=example'] }) });
  assert.equal(b.ok, true); assert.equal(b.complete, false); assert.equal(b.referrals, 1);
  assert.equal(AD.isDomainReferral('ldap://child.corp.example/DC%3Dchild%2CDC%3Dcorp'), true);
  assert.equal(AD.isDomainReferral('ldaps://x/dc=domaindnszones,dc=corp'), false);
  assert.equal(AD.isDomainReferral('뜻 모를 글'), true, '해석하지 못한 참조는 센다');
});

test('C6 · C10 · C4: syncCorp 저장과 loadTargets 대조(실제 DB)', async () => {
  const saved = await AD.saveLink('vc1', { url: 'ldaps://10.1.1.1', baseDn: 'DC=corp,DC=example', bindDn: 'cn=reader', password: 'reader-value' });
  assert.equal(saved.ok, true);
  const db = await pwDb();
  const laps = () => Object.fromEntries(db.all('SELECT name, laps FROM ad_computers WHERE corp = ?', 'vc1').map((r) => [r.name, r.laps]));
  const link = () => db.get('SELECT complete, last_reason FROM ad_links WHERE corp = ?', 'vc1');
  // ① 속성이 한 대도 안 보인 목록(옛 판 엣지의 false 포함) → 전부 모름
  let r = await AD.syncCorp('vc1', { _exec: 'local', _fetch: async () => ({ ok: true, complete: true, refsCounted: true, unreadable: 0, computers: [{ name: 'srv01', laps: null }, { name: 'srv02', laps: false }] }) });
  assert.equal(r.complete, true); assert.deepEqual(laps(), { srv01: null, srv02: null });
  // ② 한 대라도 보였으면 나머지는 없음
  await AD.syncCorp('vc1', { _exec: 'local', _fetch: async () => ({ ok: true, complete: true, refsCounted: true, unreadable: 0, computers: [{ name: 'srv01', laps: null }, { name: 'srv02', laps: true }, { name: 'sv-a17', dns: 'very-long-hostname-01.corp.example', laps: null }] }) });
  assert.deepEqual(laps(), { srv01: 0, srv02: 1, 'sv-a17': 0 });
  // ③ 대상 목록 — 컴퓨터 이름이 다른 서버를 dNSHostName 으로 찾는다(서버 등록부의 실제 항목 · loadTargets)
  const B = await import('../src/bmstor/registry.js');
  for (const [name, host] of [['very-long-hostname-01', '10.7.0.1'], ['absent-host', '10.7.0.2']]) assert.equal(B.saveBmServer({ name, host, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vc1' }).ok, true);
  const { rows } = await T.loadTargets('os');
  const adOf = Object.fromEntries(rows.filter((x) => x.key.startsWith('bm:')).map((x) => [x.name, x.ad]));
  assert.deepEqual(adOf, { 'very-long-hostname-01': 'joined', 'absent-host': 'unjoined' });
  // ④ 하위 도메인 참조가 있으면 저장도 '끝까지 읽음' 이 아니다 → 그 법인은 전부 모름
  r = await AD.syncCorp('vc1', { _exec: 'local', _fetch: async () => ({ ok: true, complete: true, refsCounted: true, unreadable: 0, referrals: 2, computers: [{ name: 'srv01', laps: null }] }) });
  assert.equal(r.complete, false); assert.equal(link().complete, 0); assert.match(link().last_reason, /하위 도메인 참조가 2개/);
  const again = await T.loadTargets('os');
  assert.deepEqual([...new Set(again.rows.filter((x) => x.key.startsWith('bm:')).map((x) => x.ad))], ['unknown']);
});

/* ── C7: 정제 ────────────────────────────────────────────────────────── */

test('C7: survey.domain 은 가입 여부(boolean|null)로 받는다', () => {
  const run = (domain) => Z.sanitizeResults('precheck', [{ key: 'k', state: 'pending', survey: { login: 'ok', family: 'windows', domain } }], ['k']).get('k').survey.domain;
  assert.equal(run(true), true); assert.equal(run(false), false);
  for (const v of [null, undefined, 'corp.example', 1, {}, ['x']]) assert.equal(run(v), null, '모르는 형은 모름 — 글자 · 수 · 객체를 싣지 않는다');
});

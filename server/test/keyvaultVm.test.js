// 키볼트 단계 2 — VM 어댑터(keyvault/adapters/vm.js): VM × 쓰이는 게스트 계정 · 저장처 둘(중앙 설정 · 엣지 배포 사본) · 확인 로그인 한 번.
//   규칙: 고르는 순서는 게스트 도구와 같은 함수 · 못 읽음은 ‘없음’ 이 아니다 · 엣지가 정하는 것을 중앙이 바꾸지 않는다 · 비밀은 응답 · 콘솔에 없다. 가짜 vCenter 는 127.0.0.1(실제 접속 없음).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

process.env.DATA_SOURCE = 'live'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
const DIR = process.env.CONFIG_DIR; const LOCAL = path.join(DIR, 'gpu-guest.json'); const COPIES = path.join(DIR, 'central-agent-gpu-guest.json'); const STOPS = path.join(DIR, 'gpu-auth-stops.json');
const SECRETS = ['Own#1', 'Grp#1', 'Win#1', 'New#2', 'Bad#9', 'Edge#1', 'Vc#good', 'Rot#7'];
/** 콘솔에 나간 모든 글 — 끝에 비밀이 없는지 본다. */
const said = []; for (const k of ['log', 'info', 'warn', 'error']) { console[k] = (...a) => { said.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); }; }

const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const VM = await import('../src/keyvault/adapters/vm.js'); const C = await import('../src/keyvault/adapters/common.js');
const G = await import('../src/gpu/settings.js'); const AG = await import('../src/central/agentGpuGuestConfig.js'); const { gpuAuthGuard, guestAccountStopDev } = await import('../src/gpu/sshCollect.js');
const ACCT = await import('../src/ossec/acctGate.js'); const CS = await import('../src/pwrotate/credsync.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js');
for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true);
for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dca'], ['vcE', 'dcb'], ['vcF', 'dcb']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);

/* ── 가짜 vCenter — 받는 계정(good)만 통하고 나머지는 InvalidGuestLogin · 로그인 수를 센다 ── */
const ENV = (x) => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body>${x}</soapenv:Body></soapenv:Envelope>`;
const FAULT = (type, msg) => ENV(`<soapenv:Fault><faultcode>ServerFaultCode</faultcode><faultstring>${msg}</faultstring><detail><${type}Fault xmlns="urn:vim25" xsi:type="${type}"></${type}Fault></detail></soapenv:Fault>`);
const SC_XML = ENV('<RetrieveServiceContentResponse xmlns="urn:vim25"><returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><viewManager type="ViewManager">ViewManager</viewManager><sessionManager type="SessionManager">SessionManager</sessionManager><guestOperationsManager type="GuestOperationsManager">guestOperationsManager</guestOperationsManager><about><version>8.0.2</version><build>1</build><apiVersion>8.0.2.0</apiVersion></about></returnval></RetrieveServiceContentResponse>');
const MGR = (name, type, v) => `<propSet><name>${name}</name><val type="${type}" xsi:type="ManagedObjectReference">${v}</val></propSet>`;
const GOM = ENV(`<RetrievePropertiesResponse xmlns="urn:vim25"><returnval><obj type="GuestOperationsManager">guestOperationsManager</obj>${MGR('processManager', 'GuestProcessManager', 'gProc')}${MGR('fileManager', 'GuestFileManager', 'gFile')}${MGR('authManager', 'GuestAuthManager', 'gAuth')}</returnval></RetrievePropertiesResponse>`);
const sv = { good: new Set(), vcLogin: 0, vcLogout: 0, guest: [], fault: '', vcBad: false, onGuest: null, other: 0 };
const srv = http.createServer(async (req, res) => {
  let b = ''; for await (const d of req) b += d; const send = (code, xml) => { res.writeHead(code, { 'content-type': 'text/xml' }); res.end(xml); };
  if (b.includes('<RetrieveServiceContent')) return send(200, SC_XML);
  if (b.includes('<Login ')) { sv.vcLogin += 1; return sv.vcBad ? send(500, FAULT('InvalidLogin', 'Cannot complete login due to an incorrect user name or password.')) : send(200, ENV('<LoginResponse xmlns="urn:vim25"><returnval><key>s1</key><userName>u</userName></returnval></LoginResponse>')); }
  if (b.includes('<Logout ')) { sv.vcLogout += 1; return send(200, ENV('<LogoutResponse xmlns="urn:vim25"></LogoutResponse>')); }
  if (b.includes('ValidateCredentialsInGuest')) {
    const vm = /<vm type="VirtualMachine">([^<]*)<\/vm>/.exec(b)?.[1]; const user = /<username>([^<]*)<\/username>/.exec(b)?.[1]; const pw = /<password>([^<]*)<\/password>/.exec(b)?.[1] ?? ''; sv.guest.push([vm, user, pw]); if (sv.onGuest) await sv.onGuest();
    if (sv.fault) return send(500, FAULT(sv.fault, `원격 원문 ${pw}`));
    return sv.good.has(`${user}/${pw}`) ? send(200, ENV('<ValidateCredentialsInGuestResponse xmlns="urn:vim25"></ValidateCredentialsInGuestResponse>')) : send(500, FAULT('InvalidGuestLogin', 'Failed to authenticate with the guest operating system using the supplied credentials.'));
  }
  if (/InGuest|ToGuest|FromGuest/.test(b)) { sv.other += 1; return send(500, FAULT('NotSupported', 'x')); }   // 게스트에 실행하는 호출은 없어야 한다
  if (b.includes('GuestOperationsManager')) return send(200, GOM);
  return send(200, ENV('<RetrievePropertiesResponse xmlns="urn:vim25"></RetrievePropertiesResponse>'));
});
await new Promise((r) => { srv.listen(0, '127.0.0.1', r); }); test.after(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }));
const HOST = `http://127.0.0.1:${srv.address().port}`;

/* ── 세상 ── */
const vm = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `${vc}-g${n}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: `10.9.0.${n}`, ...o });
const WINOS = { guestOS: 'Microsoft Windows Server 2022 (64-bit)' };
/** sites: { vcId: 엣지 이름 } — 등록부의 수집 방식 ‘엣지’ + 스냅숏이 관측한 엣지. */
function world(vms, { vcs = ['vcA', 'vcB'], sites = {}, status = {}, reg = {} } = {}) {
  const ids = [...new Set([...vcs, ...Object.keys(sites)])];
  fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: ids.map((id) => ({ id, name: `${id} 서비스`, host: HOST, username: 'administrator@vsphere.local', password: 'Vc#good', enabled: true, timeoutMs: 5000, ...(id in sites ? { collectMode: 'site', remoteAgent: sites[id] } : {}), ...(reg[id] || {}) })) }));
  store.snapshot = { ...(store.get() || {}), initial: undefined, source: 'live', vcenters: ids.map((id) => ({ id, name: `${id} 서비스`, status: status[id] || 'connected', ...(id in sites ? { collectSource: 'site', collectedBy: sites[id] } : {}) })), vms, hosts: [] };
}
/** 중앙 설정 · 엣지 사본을 처음부터(암호화 저장 — 그 저장소의 저장 함수로). */
function seed({ local = null, copies = {} } = {}) {
  for (const f of [LOCAL, COPIES, STOPS]) fs.rmSync(f, { force: true, recursive: true }); fs.writeFileSync(COPIES, '{}');   // 파일이 없으면 다시 읽기가 메모리의 앞 시험 사본을 비우지 않는다
  AG._reloadGpuGuestConfigForTest(); gpuAuthGuard._resetForTest(); ACCT._resetAcctMemoryForTest(); VM._resetVmAdapterForTest(); CS._resetGuestCopyQueueForTest();
  if (local) G.saveGpuGuestSettings(local); for (const [a, p] of Object.entries(copies)) AG.setAssignedGpuGuest(a, p);
  Object.assign(sv, { vcLogin: 0, vcLogout: 0, guest: [], fault: '', vcBad: false, onGuest: null, other: 0 }); sv.good = new Set(['svc/Own#1', 'svc/Grp#1', 'svc/New#2', 'wadm/Win#1', 'wadm/New#2', 'root/New#2']);
}
const row = async (id) => (await VM.rows()).find((r) => r.ref === `vm:${id}`); const cut = (r) => r && [r.kind, r.level, r.who, r.auth, r.state];
const localVc = (vc) => G.loadGpuGuestSettings().vcenters[vc]; const copyVc = (a, vc) => AG.getAssignedGpuGuest(a)?.vcenters?.[vc];
const clean = (x) => { const s = JSON.stringify(x); for (const v of [...SECRETS, 'enc$1$x', 'enc$1$A', '원격 원문', 'Failed to authenticate']) assert.ok(!s.includes(v), `응답에 비밀이나 원격 원문: ${v} — ${s.slice(0, 300)}`); return x; };
const own = async (id, input, o = {}) => clean(await VM.saveOwn({ id, expectAddr: (await row(id)).expectAddr, input: { auth: 'password', ...input }, by: 'owner', ...o }));
const A = 'vcA:vm-1';

test('① 대상과 쓰이는 계정 — 템플릿 · vCLS 제외, VM 전용이 먼저, Windows VM 에 Linux 공용은 쓰지 않는다, 게스트 OS 를 모르면 그렇게 말한다', async () => {
  world([vm('vcA', 1), vm('vcA', 2), vm('vcA', 3, WINOS), vm('vcA', 4, { guestOS: 'unknown' }), vm('vcA', 5, { guestOS: undefined }), vm('vcA', 6), vm('vcA', 7, { template: true }), { ...vm('vcA', 8), name: 'vCLS-1a2b' }, vm('vcB', 9), vm('vcB', 10, WINOS), vm('zz', 11)]);
  seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', winUsername: 'wadm', winPassword: 'Win#1', vms: { 'vcA:vm-2': { username: 'root', password: 'Own#1' }, 'vcA:vm-6': { username: 'svc', passwordless: true } } }, vcB: { username: 'svc', password: 'Grp#1' } } } });
  const rows = clean(await VM.rows()); assert.deepEqual(rows.map((r) => r.ref), [1, 2, 3, 4, 5, 6].map((n) => `vm:vcA:vm-${n}`).concat('vm:vcB:vm-9', 'vm:vcB:vm-10', 'vm:zz:vm-11'));
  assert.deepEqual(rows.map(cut), [['vm-linux', 'group', 'svc', 'password', 'unverified'], ['vm-linux', 'target', 'root', 'password', 'unverified'], ['vm-windows', 'group', 'wadm', 'password', 'unverified'], ['vm-linux', 'group', 'svc', 'password', 'unverified'], ['vm-linux', 'group', 'svc', 'password', 'unverified'], ['vm-linux', 'target', 'svc', '', 'unverified'], ['vm-linux', 'group', 'svc', 'password', 'unverified'], ['vm-windows', '', '', '', 'none'], ['vm-linux', '', '', '', 'none']]);
  assert.match(rows[3].why, /게스트 OS 모름/); assert.match(rows[4].why, /게스트 OS 모름/); assert.equal(rows[0].why, ''); assert.match(rows[5].why, /비밀번호 없는 계정/); assert.match(rows[7].why, /Windows VM 에는 Linux 공용 계정을 쓰지 않습니다/);
  assert.deepEqual([rows[0].corp, rows[0].group, rows[0].groupId, rows[2].groupId, rows[0].addr, rows[0].setAt, rows[0].lastOkAt, rows[0].base, rows[8].corp], ['dca', 'vcA 서비스', 'vcA|linux', 'vcA|win', '10.9.0.1', null, 0, 'vm-linux', '']);
  // 고르는 순서는 도구와 같은 함수의 답이다(모든 줄 대조)
  const s = G.loadGpuGuestSettings(); for (const r of rows) { const v = store.get().vms.find((x) => `vm:${x.id}` === r.ref); const w = /windows/i.test(v.guestOS || ''); assert.equal(ACCT.guestCredsOf(G.resolveVmCreds(s, v.vcenterId, v.id, w), w)?.username || '', r.who, r.ref); assert.ok(C.STATES.includes(r.state)); assert.ok(!r.acct.startsWith('own:'), '베어메탈 전용 계정의 열쇠 모양을 쓰지 않는다'); }
  const c = C.census(rows).get('dca\nvm-linux'); assert.deepEqual([c.total, c.covered, c.none, c.unverified], [6, 6, 0, 6]);
  // 묶음 줄과 대상 줄이 같은 열쇠로 이어진다(화면이 ‘몇 대에 걸림’ 을 세는 길)
  const gs = clean(VM.groups({ corp: 'dca', base: 'vm-linux' })); assert.deepEqual(gs.map((g) => [g.groupId, g.group, g.who, g.auth, g.state, g.setAt, rows.filter((r) => r.acct === g.acct && r.level === 'group' && r.groupId === g.groupId).length]), [['vcA|linux', 'vcA 서비스', 'svc', 'password', 'unverified', null, 3], ['vcB|linux', 'vcB 서비스', 'svc', 'password', 'unverified', null, 1]]);
  assert.deepEqual(VM.groups({ corp: 'dca', base: 'vm-windows' }).map((g) => [g.groupId, g.who]), [['vcA|win', 'wadm']], 'Linux 공용을 Windows 묶음의 계정으로 말하지 않는다'); assert.deepEqual(VM.groups({ corp: 'dcb', base: 'vm-linux' }), []);
  assert.deepEqual(clean(VM.groupChoices({ corp: 'dca', base: 'vm-windows' })).map((g) => [g.groupId, g.who, g.has, g.targets, g.note]), [['vcA|win', 'wadm', true, 1, ''], ['vcB|win', '', false, 1, '']]);
});

test('② 대상 하나 — 단계 1 · 3, 가려진 계정, 조사 작업 계정은 보이지 않는다고 말한다', async () => {
  world([vm('vcA', 1), vm('vcA', 2), vm('vcB', 3, WINOS)]); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', vms: { 'vcA:vm-2': { username: 'root', password: 'Own#1' } } }, vcB: { username: 'svc', password: 'Grp#1' } } } });
  const t = async (id) => { const x = clean(await VM.target(id)); return [x.steps.map((s) => [s.n, s.level, s.label, s.who, s.use, s.why]), x]; };
  assert.deepEqual((await t(A))[0], [[1, 'target', '', '', 'none', ''], [3, 'group', 'vcA 서비스', 'svc', 'used', '']]); assert.deepEqual((await t('vcA:vm-2'))[0], [[1, 'target', '', 'root', 'used', ''], [3, 'group', 'vcA 서비스', 'svc', 'hidden', '']]);
  const [w, x] = await t('vcB:vm-3'); assert.deepEqual(w, [[1, 'target', '', '', 'none', ''], [3, 'group', 'vcB 서비스', '', 'none', 'Windows VM 에는 Linux 공용 계정을 쓰지 않습니다']]); assert.deepEqual([x.approved, x.split, x.auths, x.lines.length, x.state], [true, false, ['password'], 1, 'none']); assert.match(x.note, /조사 작업이 따로 가진 계정은 여기 보이지 않습니다/);
  assert.equal(await VM.target('vcA:vm-99'), null); assert.equal(await VM.target(''), null); assert.equal((await VM.target(A)).expectAddr, (await row(A)).expectAddr);
});

test('③ 못 읽은 것은 모름 — 한쪽 저장처만 못 읽으면 그쪽을 쓰는 VM 만, 둘 다면 전체, 첫 수집 전은 0대가 아니다', async () => {
  world([vm('vcA', 1), vm('vcE', 2)], { vcs: ['vcA'], sites: { vcE: 'edge1' } }); const local = { vcenters: { vcA: { username: 'svc', password: 'Grp#1' } } }; const copies = { edge1: { vcenters: { vcE: { username: 'svc', password: 'Edge#1' } } } };
  seed({ local, copies }); assert.deepEqual((await VM.rows()).map((r) => r.state), ['unverified', 'unverified']); const good = fs.readFileSync(LOCAL);
  fs.rmSync(LOCAL); fs.mkdirSync(LOCAL);   // 읽기 오류(EISDIR) — 파일은 있는데 못 읽는다
  assert.equal(VM.loadError(), null); assert.deepEqual((await VM.rows()).map((r) => [r.state, r.who]), [['unknown', ''], ['unverified', 'svc']]); assert.equal(VM.groups({ corp: 'dca', base: 'vm-linux' }), null, '못 읽음은 빈 목록이 아니다'); assert.equal(VM.groupChoices({ corp: 'dca', base: 'vm-linux' }), null); assert.equal(VM.groups({ corp: 'dcb', base: 'vm-linux' }).length, 1);
  assert.deepEqual((await VM.target(A)).steps.map((s) => s.use), ['issue', 'issue']);
  // 저장은 두 저장처를 모두 읽을 수 있어야 한다 — 못 읽은 쪽에 그 vCenter 가 있는지 모른다
  const e = await own('vcE:vm-2', { username: 'svc', password: 'New#2' }, { verify: false }); assert.deepEqual([e.ok, e.code, e.status], [false, 'settings-unreadable', 503]); assert.equal(copyVc('edge1', 'vcE').vms['vcE:vm-2'], undefined);
  assert.deepEqual([(await VM.test(A)).code, (await VM.saveGroup({ groupId: 'vcA|linux', base: 'vm-linux', input: { username: 'x', password: 'New#2' } })).status], ['settings-unreadable', 503]); assert.equal(sv.vcLogin, 0);
  fs.rmdirSync(LOCAL); fs.writeFileSync(LOCAL, good); const keep = fs.readFileSync(COPIES); fs.rmSync(COPIES); fs.mkdirSync(COPIES); AG._reloadGpuGuestConfigForTest();
  assert.equal(VM.loadError(), null); assert.deepEqual((await VM.rows()).map((r) => r.state), ['unverified', 'unknown']); const d = await own(A, { username: 'root', password: 'New#2' }); assert.deepEqual([d.code, d.status], ['settings-unreadable', 503]); assert.equal(sv.vcLogin, 0, '저장하지 못할 것이면 로그인도 하지 않는다');
  fs.rmSync(LOCAL); fs.mkdirSync(LOCAL); assert.equal(VM.loadError()?.code, 'settings-unreadable'); assert.deepEqual(await VM.rows(), []);
  fs.rmdirSync(LOCAL); fs.rmdirSync(COPIES); fs.writeFileSync(LOCAL, good); fs.writeFileSync(COPIES, keep); AG._reloadGpuGuestConfigForTest(); assert.equal(VM.loadError(), null);
  store.snapshot = { ...store.get(), initial: true, vms: [] }; assert.equal(VM.loadError()?.code, 'inventory-pending'); store.snapshot = { ...store.get(), initial: undefined };
  // 손상도 못 읽음이다(보존본이 생기고 · 고칠 때까지)
  fs.writeFileSync(LOCAL, '{깨짐'); world([vm('vcA', 1)]); assert.equal((await row(A)).state, 'unknown'); assert.equal((await row(A)).state, 'unknown', '다시 물어도 같은 답(파일이 옮겨진 뒤에도)'); for (const f of fs.readdirSync(DIR)) if (f.startsWith('gpu-guest.json.corrupt')) fs.rmSync(path.join(DIR, f));
});

test('④ 저장된 비밀번호를 풀지 못한 계정 — ‘미확인’ 이 아니라 모름이고, 그 빈 값으로 로그인하지 않는다', async () => {
  world([vm('vcA', 1), vm('vcA', 2)]); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', vms: { 'vcA:vm-2': { username: 'root', password: 'Own#1' } } } } } });
  const raw = JSON.parse(fs.readFileSync(LOCAL, 'utf8')); const x = raw.vcenters.vcA.vms['vcA:vm-2']; assert.ok(x.password.startsWith('enc$')); x.password = `${x.password.slice(0, -6)}AAAAAA`; fs.writeFileSync(LOCAL, JSON.stringify(raw)); VM._resetVmAdapterForTest();
  const r = await row('vcA:vm-2'); assert.deepEqual([r.state, r.level, r.who], ['unknown', 'target', 'root']); assert.match(r.why, /비어 있습니다/); assert.equal((await row(A)).state, 'unverified');
  assert.deepEqual([(await VM.test('vcA:vm-2')).code, sv.vcLogin, sv.guest.length], ['cannot-verify', 0, 0]); assert.equal((await own('vcA:vm-2', { username: 'root' })).code, 'need-secret', '못 푼 값을 ‘유지’ 하지 않는다');
  // 이 저장소는 저장할 때마다 파일 전체를 다시 쓴다 — 못 푼 다른 비밀번호의 암호문은 그대로 남아야 한다(원래 키 · 값을 되돌리면 살아난다)
  const kept = x.password; assert.equal((await own(A, { username: 'root', password: 'New#2' })).ok, true); const after = JSON.parse(fs.readFileSync(LOCAL, 'utf8')).vcenters.vcA; assert.equal(after.vms['vcA:vm-2'].password, kept, '못 푼 암호문을 지우지 않는다'); assert.equal(localVc('vcA').vms[A].password, 'New#2'); sv.vcLogin = 0;
  // 하나도 못 풀면 다른 키다 — 새 비밀번호는 적지 않고(원래 키를 되돌리면 열 수 없다) 암호문을 그대로 둔다
  for (const o of [raw.vcenters.vcA, x]) o.password = `${o.password.slice(0, -6)}BBBBBB`; fs.writeFileSync(LOCAL, JSON.stringify(raw)); VM._resetVmAdapterForTest(); const text = fs.readFileSync(LOCAL, 'utf8');
  for (const r of [await own(A, { username: 'root', password: 'New#2' }), await own(A, { username: 'root', password: 'New#2' }, { dryRun: true }), await VM.saveGroup({ groupId: 'vcA|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' } })]) assert.deepEqual([r.ok, r.code, r.status], [false, 'key-changed', 503]);
  assert.equal(fs.readFileSync(LOCAL, 'utf8'), text); assert.equal(sv.vcLogin, 0);
  // 그 동안에도 지우기는 된다 — 지운 그 계정만 없어지고 나머지 암호문은 남는다
  assert.equal((await VM.removeOwn({ id: 'vcA:vm-2', expectAddr: (await row('vcA:vm-2')).expectAddr })).ok, true); const left = JSON.parse(fs.readFileSync(LOCAL, 'utf8')).vcenters.vcA; assert.deepEqual([left.vms?.['vcA:vm-2'], left.password], [undefined, raw.vcenters.vcA.password]);
});

test('⑤ 엣지가 수집하는 vCenter — 그 엣지의 배포 사본이 쓰이고, 사본이 없으면 ‘엣지에서 정함’ 이며 여기서 만들지 않는다', async () => {
  world([vm('vcE', 1), vm('vcF', 2)], { vcs: [], sites: { vcE: 'edge1', vcF: 'edge2' } });
  seed({ local: { vcenters: { vcE: { username: 'old', password: 'Grp#1' }, vcF: { username: 'old', password: 'Grp#1' } } }, copies: { Edge1: { enabled: true, vcenters: { vcE: { enabled: true, username: 'svc', password: 'Edge#1' } } } } });
  const [e, f] = clean(await VM.rows()); assert.deepEqual([cut(e), e.edge, e.canTest], [['vm-linux', 'group', 'svc', 'password', 'unverified'], 'edge1', false], '중앙 설정의 값이 아니라 사본의 값'); assert.deepEqual([cut(f), f.edge], [['vm-linux', '', '', '', 'edge'], 'edge2'], '‘계정 없음’ 으로 세지 않는다');
  assert.match((await VM.target('vcE:vm-1')).note, /엣지 Edge1 이 수집합니다.*저장처마다 값이 다릅니다/); assert.match((await VM.target('vcF:vm-2')).note, /엣지가 수집하는 vCenter 라 쓰이지 않습니다/);
  assert.deepEqual(VM.groups({ corp: 'dcb', base: 'vm-linux' }).map((g) => [g.groupId, g.who]), [['vcE|linux', 'svc']]); assert.deepEqual(VM.groupChoices({ corp: 'dcb', base: 'vm-linux' }).map((g) => [g.groupId, g.has, g.targets]), [['vcE|linux', true, 1], ['vcF|linux', false, 1]]); assert.match(VM.groupChoices({ corp: 'dcb', base: 'vm-linux' })[1].note, /배포 사본이 없어 그 엣지 포탈에서/);
  const before = fs.readFileSync(COPIES, 'utf8'); for (const r of [await own('vcF:vm-2', { username: 'svc', password: 'New#2' }, { verify: false }), await VM.saveGroup({ groupId: 'vcF|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' } }), await VM.removeGroup({ groupId: 'vcF|linux', base: 'vm-linux' })]) assert.deepEqual([r.ok, r.code, r.status], [false, 'edge-delegated', 409]);
  assert.equal(fs.readFileSync(COPIES, 'utf8'), before); assert.equal(localVc('vcF').username, 'old', '쓰이지 않는 중앙 값도 건드리지 않는다');
  // 확인할 수 없는 곳 — 까닭을 말하고, 끄면 ‘미확인’ 으로 두 저장처에 같은 값
  const c = await own('vcE:vm-1', { username: 'root', password: 'New#2' }); assert.deepEqual([c.code, c.status], ['cannot-verify', 409]); assert.match(c.reason, /엣지가 수집하는/); assert.equal(copyVc('edge1', 'vcE').vms['vcE:vm-1'], undefined);
  const s = await own('vcE:vm-1', { username: 'root', password: 'New#2' }, { verify: false }); assert.deepEqual([s.ok, s.unverified, s.stores], [true, true, ['엣지 Edge1(다음 수신 때 반영)', '중앙']]);
  for (const v of [copyVc('edge1', 'vcE'), localVc('vcE')]) assert.deepEqual(v.vms['vcE:vm-1'], { username: 'root', password: 'New#2' }); assert.deepEqual([copyVc('edge1', 'vcE').enabled, AG.getAssignedGpuGuest('edge1').enabled, localVc('vcE').enabled], [true, true, false], '수집 켜짐은 그대로');
  const g = clean(await VM.saveGroup({ groupId: 'vcE|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' } })); assert.deepEqual([g.ok, g.unverified, g.effect.uses], [true, true, 0]); assert.match(g.note, /확인하지 않고 저장했습니다 — 엣지가 수집하는/); assert.deepEqual([copyVc('edge1', 'vcE').password, localVc('vcE').password], ['New#2', 'New#2']); assert.deepEqual([sv.vcLogin, sv.guest.length], [0, 0], '중앙은 엣지의 vCenter 에 로그인하지 않는다');
  // 사본이 여럿이면 지금 수집하는 엣지의 것이 쓰인다 · 누가 수집하는지 모르면 어느 값이 쓰이는지 모른다
  AG.setAssignedGpuGuest('edge9', { vcenters: { vcE: { username: 'other', password: 'Edge#1' } } }); const by = (n) => { store.snapshot = { ...store.get(), vcenters: store.get().vcenters.map((v) => ({ ...v, collectedBy: n })) }; }; by('EDGE9'); assert.deepEqual([(await row('vcE:vm-1')).who, (await VM.target('vcE:vm-1')).edge], ['other', 'EDGE9']); by('edge1'); assert.equal((await row('vcE:vm-1')).who, 'root');
  by(''); fs.writeFileSync(path.join(DIR, 'vcenters.json'), fs.readFileSync(path.join(DIR, 'vcenters.json'), 'utf8').replaceAll('"remoteAgent":"edge1"', '"remoteAgent":""'));
  assert.equal((await row('vcE:vm-1')).state, 'unknown'); assert.equal((await own('vcE:vm-1', { username: 'root', password: 'New#2' }, { verify: false })).code, 'edge-unknown');
});

test('⑥ VM 전용 계정 저장 — 먼저 한 번 로그인하고, 쓰이는 저장처에만(맡지 않은 엣지의 사본에는 새 비밀번호를 보내지 않는다), 다른 설정은 그대로', async () => {
  world([vm('vcA', 1), vm('vcA', 2)]); const other = { username: 'keep', password: 'Own#1' };
  seed({ local: { enabled: true, pollIntervalMs: 120_000, vcenters: { vcA: { enabled: true, username: 'svc', password: 'Grp#1', vms: { 'vcA:vm-2': other }, vmIps: { 'vcA:vm-1': '10.9.0.1' } } } }, copies: { edge7: { enabled: true, vcenters: { vcA: { enabled: true, username: 'svc', password: 'Grp#1' } } }, edge8: { vcenters: { vcZ: { username: 'z', password: 'Edge#1' } } } } });
  const z = JSON.stringify(AG.getAssignedGpuGuest('edge8')); const dry = await own(A, { username: 'root', password: 'New#2' }, { dryRun: true }); assert.deepEqual([dry.ok, dry.dry, dry.effect.uses], [true, true, 1]); assert.equal(dry.effect.note, undefined, '그 사본에 이 VM 의 계정이 없으면 말할 것이 없다'); assert.deepEqual([sv.vcLogin, localVc('vcA').vms[A]], [0, undefined], '미리 묻기는 로그인도 쓰기도 하지 않는다');
  const r = await own(A, { username: 'root', password: 'New#2' }); assert.deepEqual([r.ok, r.verified, r.stores], [true, { server: 'vcA-g1', ok: true }, ['중앙']]);
  assert.deepEqual([sv.vcLogin, sv.vcLogout, sv.guest, sv.other], [1, 1, [['vm-1', 'root', 'New#2']], 0], '게스트 로그인은 한 번 · 게스트에 실행하는 호출은 없다');
  assert.deepEqual([localVc('vcA').vms[A], copyVc('edge7', 'vcA').vms?.[A]], [{ username: 'root', password: 'New#2' }, undefined], '담당이 아닌 엣지에는 가지 않는다');
  const l = G.loadGpuGuestSettings(); assert.deepEqual([l.enabled, l.pollIntervalMs, l.vcenters.vcA.enabled, l.vcenters.vcA.username, l.vcenters.vcA.password, l.vcenters.vcA.vms['vcA:vm-2'], l.vcenters.vcA.vmIps], [true, 120_000, true, 'svc', 'Grp#1', other, { 'vcA:vm-1': '10.9.0.1' }]); assert.equal(JSON.stringify(AG.getAssignedGpuGuest('edge8')), z, '그 vCenter 를 담지 않은 엣지는 그대로');
  assert.ok(!fs.readFileSync(LOCAL, 'utf8').includes('New#2') && !fs.readFileSync(COPIES, 'utf8').includes('New#2'), '봉인해 저장한다');
  const now = await row(A); assert.deepEqual(cut(now), ['vm-linux', 'target', 'root', 'password', 'ok']); assert.ok(now.lastOkAt > 0); assert.equal(now.setAt, null, '이 저장소에는 값을 넣은 시각이 없다');
  // 틀린 값 — 저장하지 않는다 · 한 번만 · 저장된 계정의 정지 기록도 만들지 않는다
  sv.guest = []; const bad = await own(A, { username: 'root', password: 'Bad#9' }); assert.deepEqual([bad.ok, bad.code, bad.status, bad.verified.kind], [false, 'verify-failed', 409, 'auth']); assert.equal(sv.guest.length, 1); assert.equal(localVc('vcA').vms[A].password, 'New#2'); assert.equal((await row(A)).state, 'ok');
  // 저장된 계정이 거부돼 멈춰 있으면 — 넣어 본 다른 값의 거부가 그 기록을 덮어 주기 수집을 다시 풀지 않는다 · 값이 통하면 새 값으로 ‘통함’
  const dev = { id: `vm|vcA|${A}`, username: 'root', password: 'New#2' }; gpuAuthGuard.markAuthStopped(dev.id, dev, 'x'); assert.equal((await own(A, { username: 'root', password: 'Bad#9' })).code, 'verify-failed'); assert.equal((await row(A)).state, 'rejected'); gpuAuthGuard.clearAuthStop(dev.id);
  // 담당을 옮긴 뒤 남은 사본 — 이 VM 의 예전 계정이 있으면 그렇다고 말하고(새 값은 보내지 않는다), 지울 때는 거기서도 지운다
  AG.setAssignedGpuGuest('edge7', { vcenters: { vcA: { vms: { [A]: { username: 'old', password: 'Own#1' } } } } }); VM._resetVmAdapterForTest(); const n3 = await own(A, { username: 'root', password: 'New#3' }, { verify: false }); assert.deepEqual([n3.ok, n3.stores], [true, ['중앙']]); assert.match(n3.effect.note, /edge7 의 배포 사본에 이 vCenter 의 예전 계정이 남아 있습니다/); assert.equal(copyVc('edge7', 'vcA').vms[A].password, 'Own#1');
  const rm = await VM.removeOwn({ id: A, expectAddr: (await row(A)).expectAddr }); assert.equal(rm.ok, true); assert.match(rm.effect.note, /edge7 의 배포 사본에서도 지웁니다/); assert.deepEqual([localVc('vcA').vms[A], copyVc('edge7', 'vcA').vms?.[A]], [undefined, undefined]); assert.equal((await own(A, { username: 'root', password: 'New#2' })).ok, true);
  // 같은 값 — 로그인도 쓰기도 없다
  sv.guest = []; const text = fs.readFileSync(LOCAL, 'utf8'); const same = await own(A, { username: 'root' }); assert.deepEqual([same.ok, same.unchanged, sv.guest.length, fs.readFileSync(LOCAL, 'utf8') === text], [true, true, 0, true]);
});

test('⑦ 자격 칸 — 화면과 다름 · 비밀번호 없음 · 되묻기 · 도메인 이름 · 방식 · 없는 VM', async () => {
  world([vm('vcA', 1), vm('vcA', 2, WINOS), vm('vcA', 3), vm('vcA', 4)]); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', winUsername: 'CORP\\wadm', winPassword: 'Win#1', vms: { 'vcA:vm-3': { username: 'root', password: 'Own#1' }, 'vcA:vm-4': { username: 'svc', passwordless: true } } } } } });
  const code = async (id, input, o) => { const r = await own(id, input, o); return [r.code, r.status]; };
  assert.deepEqual([(await VM.saveOwn({ id: A, expectAddr: 'x', input: { username: 'root', password: 'New#2' } })).code, (await VM.saveOwn({ id: A, input: { username: 'root', password: 'New#2' } })).code, (await VM.saveOwn({ id: 'vcA:vm-77', expectAddr: 'x', input: {} })).status], ['moved', 'moved', 404]);
  const old = (await row(A)).expectAddr; G.saveGpuGuestSettings({ vcenters: { vcA: { username: 'svc2', password: 'Grp#1' } } }); assert.equal((await VM.saveOwn({ id: A, expectAddr: old, input: { username: 'root', password: 'New#2' } })).code, 'moved', '쓰이는 계정이 화면과 다르다');
  assert.deepEqual(await code(A, { username: 'svc2' }), ['need-secret', 400], '공용 계정과 이름이 같아도 전용의 비밀번호로 이어받지 않는다'); assert.deepEqual(await code('vcA:vm-3', { username: 'admin' }), ['need-secret', 400], '이름을 바꾸면 다시 넣는다'); assert.deepEqual(await code('vcA:vm-3', { username: 'root', password: '********' }), [undefined, undefined], '가림 글자는 값이 아니다 — 유지');
  assert.deepEqual(await code(A, { username: 'root', password: ' New#2' }), ['confirm-password', 409]); assert.deepEqual(await code(A, { username: 'root', password: 'root' }), ['confirm-password', 409]); assert.equal((await own(A, { username: 'root', password: 'root', ackPassword: true }, { dryRun: true })).ok, true);
  assert.deepEqual([await code(A, { username: '', password: 'New#2' }), await code(A, { username: 'a b', password: 'New#2' }), await code(A, { username: 'root', password: 'New#2', auth: 'ssh-key' }), await code(A, { username: 'root', password: 'enc$1$x' })], [['bad-username', 400], ['bad-username', 400], ['bad-auth', 400], ['sealed-input', 400]]);
  const d = await own('vcA:vm-2', { username: 'CORP\\adm', password: 'New#2' }); assert.deepEqual([d.code, d.status], ['bad-username', 400]); assert.match(d.reason, /아직 도메인 계정을 받지 않습니다/);
  assert.equal(sv.vcLogin, 0); const w = await VM.saveGroup({ groupId: 'vcA|win', base: 'vm-windows', input: { username: 'CORP\\wadm', password: 'New#2' }, dryRun: true }); assert.equal(w.code, 'need-verify', '이미 저장돼 쓰이는 도메인 표기 이름은 비밀번호만 바꿀 수 있다');
  assert.equal((await row('vcA:vm-4')).auth, ''); assert.match((await own('vcA:vm-4', { username: 'svc' })).reason, /비밀번호 없는 계정/); const pl = await own('vcA:vm-4', { username: 'svc', password: 'New#2' }); assert.equal(pl.ok, true); assert.deepEqual([localVc('vcA').vms['vcA:vm-4'], (await row('vcA:vm-4')).auth], [{ username: 'svc', password: 'New#2' }, 'password']);
});

test('⑧ 확인할 수 없는 VM — 까닭을 말하고, Row.canTest · 접속 시험 · 저장이 같은 판정이다', async () => {
  const cases = { 1: [{ powerState: 'POWERED_OFF' }, /꺼진 VM/], 2: [{ toolsStatus: 'NOT_RUNNING' }, /VMware Tools/], 3: [{ powerState: undefined }, /모릅니다/] };
  world([...Object.entries(cases).map(([n, [o]]) => vm('vcA', Number(n), o)), vm('vcA', 4), vm('vcB', 5), vm('vcC', 6), vm('vcD', 7)], { vcs: ['vcA', 'vcB', 'vcC'], status: { vcB: 'unreachable' }, reg: { vcC: { enabled: false } } }); seed({ local: { vcenters: Object.fromEntries(['vcA', 'vcB', 'vcC', 'vcD'].map((x) => [x, { username: 'svc', password: 'Grp#1' }])) } });
  const why = { ...Object.fromEntries(Object.entries(cases).map(([n, [, re]]) => [`vcA:vm-${n}`, re])), 'vcB:vm-5': /닿지 않/, 'vcC:vm-6': /비활성/, 'vcD:vm-7': /등록된 vCenter 가 아닙니다/ };
  for (const [id, re] of Object.entries(why)) { const r = await row(id); assert.equal(r.canTest, false, id); const s = await own(id, { username: 'root', password: 'New#2' }); const x = clean(await VM.test(id)); for (const y of [s, x]) { assert.deepEqual([y.ok, y.code, y.status], [false, 'cannot-verify', 409], id); assert.match(y.reason, re); } assert.match((await VM.target(id)).testWhy, re); }
  assert.equal((await row('vcA:vm-4')).canTest, true); assert.deepEqual([sv.vcLogin, localVc('vcA').vms], [0, {}]);
  const off = await own(A, { username: 'root', password: 'New#2' }, { verify: false }); assert.deepEqual([off.ok, off.unverified, off.verified, sv.vcLogin, (await row(A)).state], [true, true, undefined, 0, 'unverified']);
  store.snapshot = { ...store.get(), source: 'mock' }; assert.equal((await row('vcA:vm-4')).canTest, false, '데모에서는 접속하지 않는다');
});

test('⑨ vCenter 공용 계정 — 후보 가운데 한 대에 먼저 로그인, 후보는 전용 계정이 없고 지금 붙을 수 있는 VM 만 50대까지', async () => {
  world([...Array.from({ length: 60 }, (_, i) => vm('vcA', i + 1)), vm('vcA', 61, { powerState: 'POWERED_OFF' }), vm('vcA', 62), vm('vcA', 70, WINOS)]); seed({ local: { vcenters: { vcA: { enabled: true, vms: { 'vcA:vm-62': { username: 'own', password: 'Own#1' } } } } }, copies: { edge7: { vcenters: { vcA: { username: 'svc', password: 'Edge#1' } } } } });
  const save = async (o) => clean(await VM.saveGroup({ groupId: 'vcA|linux', base: 'vm-linux', input: { auth: 'password', username: 'svc', password: 'New#2' }, by: 'owner', ...o }));
  for (const o of [{}, { dryRun: true }]) { const r = await save(o); assert.deepEqual([r.code, r.status, r.candidates.length, r.effect.uses], ['need-verify', 409, 50, 61]); assert.deepEqual(r.candidates.slice(0, 2), [{ id: 'vm:vcA:vm-1', name: 'vcA-g1' }, { id: 'vm:vcA:vm-2', name: 'vcA-g2' }]); assert.match(r.effect.note, /전용 계정이 있는 1대는 그대로/); }
  for (const verifyId of ['vm:vcA:vm-61', 'vm:vcA:vm-62', 'vm:vcA:vm-70', 'vm:vcA:vm-999']) assert.equal((await save({ verifyId })).code, 'need-verify', verifyId); assert.deepEqual([sv.vcLogin, (await save({ verifyId: 'vm:vcA:vm-3', dryRun: true })).ok, sv.vcLogin], [0, true, 0]);
  const bad = await save({ verifyId: 'vm:vcA:vm-3', input: { username: 'svc', password: 'Bad#9' } }); assert.deepEqual([bad.code, bad.verified.server, localVc('vcA').username], ['verify-failed', 'vcA-g3', '']); sv.guest = [];
  const r = await save({ verifyId: 'vm:vcA:vm-3' }); assert.deepEqual([r.ok, r.verified, r.effect.uses, r.stores, sv.guest.length], [true, { server: 'vcA-g3', ok: true }, 61, ['중앙'], 1]); assert.match(r.effect.note, /edge7 의 배포 사본에 이 vCenter 의 예전 계정이/);
  const v = localVc('vcA'); assert.deepEqual([v.enabled, v.username, v.password, v.winUsername, v.vms['vcA:vm-62'].username], [true, 'svc', 'New#2', '', 'own']); assert.equal(copyVc('edge7', 'vcA').password, 'Edge#1', '담당이 아닌 엣지의 사본에 새 비밀번호를 적지 않는다');
  const rows = await VM.rows(); assert.deepEqual([rows.find((x) => x.ref === 'vm:vcA:vm-3').state, rows.find((x) => x.ref === 'vm:vcA:vm-4').state], ['ok', 'unverified'], '한 대의 성공을 나머지의 성공으로 말하지 않는다'); const [g] = VM.groups({ corp: 'dca', base: 'vm-linux' }); assert.deepEqual([g.state, g.verifiedOn], ['ok', 'vcA-g3']);
  // Windows 쪽은 다른 칸이다 · 켜진 VM 이 없으면 까닭과 함께 확인 없이
  const w = clean(await VM.saveGroup({ groupId: 'vcA|win', base: 'vm-windows', input: { username: 'wadm', password: 'Win#1' }, verifyId: 'vm:vcA:vm-70' })); assert.equal(w.ok, true); assert.deepEqual([localVc('vcA').winUsername, localVc('vcA').winPassword, localVc('vcA').username], ['wadm', 'Win#1', 'svc']);
  world([vm('vcB', 1, { powerState: 'POWERED_OFF' })]); const pre = await VM.saveGroup({ groupId: 'vcB|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' }, dryRun: true }); assert.deepEqual([pre.ok, pre.dry, pre.unverified, localVc('vcB')], [true, true, true, undefined]); assert.match(pre.note, /저장 전에 확인할 수 없습니다/); const b = clean(await VM.saveGroup({ groupId: 'vcB|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' } })); assert.deepEqual([b.ok, b.unverified, localVc('vcB').enabled, localVc('vcB').username], [true, true, false, 'svc'], '새로 만든 항목의 수집은 꺼진 채다'); assert.match(b.note, /켜져 있고 VMware Tools 가 도는 것이 없습니다/);
  assert.deepEqual([(await VM.saveGroup({ groupId: 'vcA|win', base: 'vm-linux', input: {} })).code, (await VM.saveGroup({ groupId: 'vcA', base: 'vm-linux', input: {} })).code, (await VM.saveGroup({ groupId: 'nope|linux', base: 'vm-linux', input: {} })).status], ['bad-group', 'bad-group', 404]);
  // 인벤토리를 믿을 수 없으면 수를 말하지 않는다
  world([vm('vcA', 1)], { status: { vcA: 'unreachable' } }); assert.equal((await VM.removeGroup({ groupId: 'vcA|linux', base: 'vm-linux', dryRun: true })).effect.losing, null); assert.equal(VM.groupChoices({ corp: 'dca', base: 'vm-linux' }).find((x) => x.groupId === 'vcA|linux').targets, null);
});

test('⑩ 지우기 — 전용을 지우면 공용으로, 공용을 지우면 계정 없음 · 담은 저장처 모두에서 · 나머지는 그대로', async () => {
  world([vm('vcA', 1), vm('vcA', 2), vm('vcA', 3, WINOS)]); const p = { vcenters: { vcA: { enabled: true, username: 'svc', password: 'Grp#1', winUsername: 'wadm', winPassword: 'Win#1', vms: { [A]: { username: 'root', password: 'Own#1' }, 'vcA:vm-2': { username: 'two', password: 'Own#1' } } } } }; seed({ local: p, copies: { edge7: p } });
  const e = (await row(A)).expectAddr; const dry = clean(await VM.removeOwn({ id: A, expectAddr: e, dryRun: true })); assert.deepEqual([dry.ok, dry.effect.after, localVc('vcA').vms[A].username], [true, 'group', 'root']); assert.equal((await VM.removeOwn({ id: A, expectAddr: 'x' })).code, 'moved');
  const r = clean(await VM.removeOwn({ id: A, expectAddr: e })); assert.deepEqual([r.ok, r.stores], [true, ['중앙', '엣지 edge7(다음 수신 때 반영)']]); for (const v of [localVc('vcA'), copyVc('edge7', 'vcA')]) assert.deepEqual([A in v.vms, v.vms['vcA:vm-2'].username, v.username], [false, 'two', 'svc']); assert.deepEqual(cut(await row(A)), ['vm-linux', 'group', 'svc', 'password', 'unverified']); assert.equal((await VM.removeOwn({ id: A, expectAddr: (await row(A)).expectAddr })).status, 404);
  const g = clean(await VM.removeGroup({ groupId: 'vcA|linux', base: 'vm-linux', dryRun: true })); assert.deepEqual([g.ok, g.effect.losing, localVc('vcA').username], [true, 1, 'svc'], '전용 계정이 있는 VM 은 잃지 않는다'); assert.equal((await VM.removeGroup({ groupId: 'vcA|linux', base: 'vm-linux' })).ok, true);
  for (const v of [localVc('vcA'), copyVc('edge7', 'vcA')]) assert.deepEqual([v.username, v.password, v.winUsername, v.winPassword, v.enabled], ['', '', 'wadm', 'Win#1', true], '비밀번호도 함께 지운다'); assert.equal((await row(A)).state, 'none'); assert.equal((await row('vcA:vm-3')).who, 'wadm'); assert.equal((await VM.removeGroup({ groupId: 'vcA|linux', base: 'vm-linux' })).status, 404);
  assert.equal(sv.vcLogin, 0);
});

test('⑪ 정지 기록 — VM 단위는 ‘거부’ · 계정 단위는 ‘정지’ · 못 읽으면 모름 · 보기만 해서 풀리지 않고, 값을 바꾸면 풀린다', async () => {
  world([vm('vcA', 1), vm('vcA', 2), vm('vcE', 3)], { vcs: ['vcA'], sites: { vcE: 'edge1' } }); const cr = { username: 'svc', password: 'Grp#1' }; const s = { vcenters: { vcA: cr } }; seed({ local: s, copies: { edge1: { vcenters: { vcE: cr } } } });
  const dev = { id: `vm|vcA|${A}`, ...cr }; gpuAuthGuard.markAuthStopped(dev.id, dev, '게스트 로그인 실패'); for (let i = 0; i < 2; i += 1) assert.deepEqual((await VM.rows()).map((r) => r.state), ['rejected', 'unverified', 'unverified']); assert.ok(gpuAuthGuard.peekAuthStop(dev), '기록이 남아 있다'); assert.ok((await row(A)).stoppedAt > 0);
  const acct = guestAccountStopDev('vcA', cr); gpuAuthGuard.markAuthStopped(acct.id, acct, ACCT.CONFIRMED_REASON); assert.deepEqual((await VM.rows()).map((r) => r.state), ['stopped', 'stopped', 'unverified'], '엣지가 붙는 VM 은 중앙의 기록으로 말하지 않는다'); assert.equal(VM.groups({ corp: 'dca', base: 'vm-linux' })[0].state, 'stopped');
  G.saveGpuGuestSettings({ vcenters: { vcA: { username: 'svc', password: 'New#2' } } }); assert.deepEqual((await VM.rows()).map((r) => r.state), ['unverified', 'unverified', 'unverified'], '다른 비밀번호의 기록이다');
  gpuAuthGuard._resetForTest(); fs.mkdirSync(STOPS); try { assert.deepEqual((await VM.rows()).map((r) => r.state), ['unknown', 'unknown', 'unverified']); assert.match((await row(A)).why, /정지 기록 파일을 읽지 못했습니다/); } finally { fs.rmdirSync(STOPS); gpuAuthGuard._resetForTest(); }
});

test('⑫ 접속 시험 — 저장된 자격으로 한 번 · 성공은 정지를 풀고, 거부는 그 VM 만 · 이어진 거부는 장부가 막는다 · 원격 원문은 싣지 않는다', async () => {
  world([1, 2, 3, 4, 5].map((n) => vm('vcA', n))); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1' } } } }); const cr = { username: 'svc', password: 'Grp#1' }; const dev = { id: `vm|vcA|${A}`, ...cr }; gpuAuthGuard.markAuthStopped(dev.id, dev, 'x');
  const go = async (id) => clean(await VM.test(id, { by: 'owner' })); assert.deepEqual(await go(A), { ok: true, kind: 'ok', reason: '', account: 'svc', who: 'svc' }); assert.deepEqual([(await row(A)).state, gpuAuthGuard.peekAuthStop(dev), sv.guest.length, sv.vcLogin, sv.vcLogout], ['ok', null, 1, 1, 1]);
  // 게스트 작업 오류 — 계정 거부가 아니다
  sv.fault = 'GuestOperationsUnavailable'; const f = await go('vcA:vm-2'); assert.equal(f.ok, false); assert.notEqual(f.kind, 'auth'); assert.equal((await row('vcA:vm-2')).state, 'unverified'); sv.fault = '';
  // 저장된 비밀번호가 틀렸다 — VM 마다 한 번, 서로 다른 VM 세 대 뒤에는 같은 계정으로 더 보내지 않는다
  G.saveGpuGuestSettings({ vcenters: { vcA: { username: 'svc', password: 'Bad#9' } } }); assert.equal((await row(A)).state, 'unverified', '통했던 것은 예전 비밀번호다'); sv.guest = []; const b = await go('vcA:vm-2'); assert.deepEqual([b.ok, b.kind, sv.guest.length], [false, 'auth', 1]); assert.equal((await row('vcA:vm-2')).state, 'rejected'); assert.equal((await row('vcA:vm-3')).state, 'unverified');
  const kinds = []; for (const n of [3, 4, 5]) kinds.push((await go(`vcA:vm-${n}`)).kind); assert.equal(kinds.at(-1), 'blocked', JSON.stringify(kinds)); const n0 = sv.guest.length; assert.equal((await go(A)).kind, 'blocked'); assert.equal(sv.guest.length, n0, '막힌 계정으로 로그인하지 않는다');
  // 계정이 없거나 · vCenter 로그인이 거부되면 게스트까지 가지 않는다
  seed({ local: { vcenters: { vcA: {} } } }); assert.equal((await go(A)).code, 'no-account'); G.saveGpuGuestSettings({ vcenters: { vcA: cr } }); sv.vcBad = true; const v = await go(A); assert.deepEqual([v.ok, v.kind, sv.guest.length], [false, 'vcenter', 0]); const again = await go(A); assert.deepEqual([again.code, sv.vcLogin], ['cannot-verify', 1], '멈춘 vCenter 계정으로 다시 로그인하지 않는다'); const { vcAuthGuard } = await import('../src/vcenter/restClient.js'); vcAuthGuard._resetForTest();
});

test('⑬ 확인하는 사이의 변화 — 누가 고쳤거나 VM 이 사라졌으면 덮지 않는다 · 같은 VM 을 겹쳐 시험하지 않는다', async () => {
  world([vm('vcA', 1), vm('vcA', 2)]); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', vms: { [A]: { username: 'root', password: 'Own#1' } } } } } });
  sv.onGuest = () => { G.saveGpuGuestSettings({ vcenters: { vcA: { vms: { [A]: { username: 'root', password: 'Rot#7' } } } } }); }; assert.equal((await own(A, { username: 'root', password: 'New#2' })).code, 'moved'); assert.equal(localVc('vcA').vms[A].password, 'Rot#7');
  sv.onGuest = () => { G.saveGpuGuestSettings({ vcenters: { vcA: { password: 'Rot#7' } } }); }; assert.equal((await VM.saveGroup({ groupId: 'vcA|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' }, verifyId: 'vm:vcA:vm-2' })).code, 'moved'); assert.equal(localVc('vcA').password, 'Rot#7');
  // 저장 직전에 화면이 본 회차를 다시 묻는다(targets.js 의 still — 만료일 · 메모만 바뀐 것) — 통한 로그인은 말하고 저장하지 않는다
  sv.onGuest = null; const still = () => ({ ok: false, code: 'moved', status: 409, reason: 'x' }); let w = await own(A, { username: 'root', password: 'New#2' }, { still }); assert.deepEqual([w.code, w.verified?.ok, localVc('vcA').vms[A].password], ['moved', true, 'Rot#7']);
  w = await VM.saveGroup({ groupId: 'vcA|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' }, verifyId: 'vm:vcA:vm-2', still }); assert.deepEqual([w.code, w.verified?.ok, localVc('vcA').password], ['moved', true, 'Rot#7']);
  const id = 'vcA:vm-2'; const e = (await row(id)).expectAddr; sv.onGuest = () => { store.snapshot = { ...store.get(), vms: store.get().vms.filter((v) => v.id !== id) }; }; assert.equal((await VM.saveOwn({ id, expectAddr: e, input: { username: 'root', password: 'New#2' } })).status, 404); assert.equal(localVc('vcA').vms[id], undefined);
  sv.onGuest = null; sv.good.add('root/Rot#7'); const two = await Promise.all([VM.test(A), VM.test(A)]); assert.deepEqual(two.map((x) => x.kind).sort(), ['busy', 'ok']);
});

test('⑭ 일괄 비밀번호 변경이 모아 둔 쓰기 — 먼저 비우고 저장한다(뒤늦게 써져 새 값을 덮지 않는다)', async () => {
  world([vm('vcA', 1)]); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', vms: { [A]: { username: 'root', password: 'Own#1' } } } } } });
  assert.deepEqual((await CS.syncStored({ key: `vm:${A}`, vcenterId: 'vcA', family: 'linux' }, 'root', 'Rot#7')).updated, ['gpu-guest']); assert.equal(localVc('vcA').vms[A].password, 'Own#1', '아직 줄에 있다');
  assert.equal((await own(A, { username: 'root', password: 'New#2' }, { verify: false })).ok, true); CS.flushGuestCopies(); assert.equal(localVc('vcA').vms[A].password, 'New#2');
});

test('⑭-2 아직 세지 못한 vCenter — 닿지 않고 VM 이 하나도 없는 곳만 ‘모름’ 으로 · 꺼 둔 곳 · 목록을 받은 곳은 아니다', () => {
  world([vm('vcA', 1), vm('vcC', 1)], { vcs: ['vcA', 'vcB', 'vcC', 'vcD'], status: { vcB: 'unreachable', vcC: 'unreachable', vcD: 'unreachable' }, reg: { vcD: { enabled: false } } }); seed({});
  const g = VM.gaps(); assert.deepEqual(g.map((x) => [x.kinds, x.why]), [[['vm-linux', 'vm-windows'], 'vCenter ‘vcB 서비스’ 의 VM 목록을 아직 받지 못했습니다']]);
});
test('⑮ 저장처 하나에 쓰지 못함 — 숨기지 않고 말하고, 쓰지 못한 값이 엣지에 내려가지 않는다 · 쓰이는 저장처에 못 쓰면 저장하지 않은 것이다', async () => {
  world([vm('vcA', 1), vm('vcE', 2)], { vcs: ['vcA'], sites: { vcE: 'edge7' } }); const cr = { username: 'svc', password: 'Grp#1' }; const p = { vcenters: { vcA: cr } }; const q = { vcenters: { vcA: { ...cr, vms: { [A]: { username: 'old', password: 'Own#1' } } }, vcE: { ...cr, vms: { 'vcE:vm-2': { username: 'svc', passwordless: true } } } } };
  /** 메모리의 사본은 읽히는데 디스크에 쓸 수 없다. */ const jam = () => { fs.rmSync(COPIES, { recursive: true }); fs.mkdirSync(path.join(COPIES, 'x'), { recursive: true }); }; const free = () => fs.rmSync(COPIES, { recursive: true });
  seed({ local: { vcenters: { ...p.vcenters, vcE: cr } }, copies: { edge7: q } }); const was = JSON.stringify(AG.getAssignedGpuGuest('edge7').vcenters);
  // 엣지가 수집하는 VM — 쓰이는 사본에는 썼는데 뒤따르는 중앙 설정에 못 썼다: 저장된 것이고, 저장처마다 값이 다르다고 말한다
  const mv = fs.renameSync; fs.renameSync = (a, b) => { if (String(b).endsWith('gpu-guest.json') && !String(b).includes('central-')) throw Object.assign(new Error('디스크 New#2'), { code: 'ENOSPC' }); return mv(a, b); };
  let r; try { r = await own('vcE:vm-2', { username: 'root', password: 'New#2' }, { verify: false }); } finally { fs.renameSync = mv; }
  assert.deepEqual([r.ok, r.stores, r.failedStores], [true, ['엣지 edge7(다음 수신 때 반영)'], ['중앙']]); assert.match(r.note, /쓰지 못했습니다/); assert.equal(copyVc('edge7', 'vcE').vms['vcE:vm-2'].password, 'New#2');
  seed({ local: p, copies: { edge7: q } }); jam();
  // 쓰이는 저장처가 그 사본이면 저장하지 않은 것이다 — 네 동작 모두 예전 값 그대로(비밀번호 없는 계정 표지까지)
  const e = (await row('vcE:vm-2')).expectAddr; const ops = [await own('vcE:vm-2', { username: 'svc', password: 'New#2' }, { verify: false }), await VM.removeOwn({ id: 'vcE:vm-2', expectAddr: e }), await VM.saveGroup({ groupId: 'vcE|linux', base: 'vm-linux', input: { username: 'svc', password: 'New#2' } }), await VM.removeGroup({ groupId: 'vcE|linux', base: 'vm-linux' })];
  for (const x of ops) assert.deepEqual([clean(x).ok, x.code, x.status], [false, 'save-failed', 500]); assert.equal(JSON.stringify(AG.getAssignedGpuGuest('edge7').vcenters), was);
  free();
  // 중앙 설정에 못 쓰면(디스크) 엣지 사본도 건드리지 않는다
  seed({ local: p, copies: { edge7: { vcenters: { vcA: cr } } } }); const real = fs.renameSync; fs.renameSync = () => { throw Object.assign(new Error('디스크 New#2'), { code: 'ENOSPC' }); };
  try { const f = await own(A, { username: 'root', password: 'New#2' }); assert.deepEqual([f.ok, f.code, f.status], [false, 'save-failed', 500]); } finally { fs.renameSync = real; } assert.deepEqual([localVc('vcA').vms[A], copyVc('edge7', 'vcA').vms[A], (await row(A)).who], [undefined, undefined, 'svc']);
});

test('⑮-2 평문 저장 포탈 — 예전 저장 규약 그대로 저장하고, 응답에는 값이 없다', async () => {
  VAULT.saveSecretsPolicy({ mode: 'plain' }); try {
    world([vm('vcA', 1)]); seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1' } } } }); assert.equal(JSON.parse(fs.readFileSync(LOCAL, 'utf8')).vcenters.vcA.password, 'Grp#1'); assert.equal((await row(A)).state, 'unverified');
    const r = await own(A, { username: 'root', password: 'New#2' }); assert.deepEqual([r.ok, r.verified?.ok], [true, true]); assert.equal(JSON.parse(fs.readFileSync(LOCAL, 'utf8')).vcenters.vcA.vms[A].password, 'New#2'); assert.equal(clean(await VM.target(A)).state, 'ok');
  } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
});

test('⑯ VM 8,000대 · 전용 계정 2,000개 — 이벤트 루프를 오래 막지 않는다(실측을 남긴다)', async (t) => {
  const vcs = Array.from({ length: 28 }, (_, i) => `big${i}`); const vms = Array.from({ length: 8000 }, (_, i) => vm(vcs[i % 28], i, i % 3 ? {} : WINOS)); world(vms, { vcs });
  const local = { vcenters: Object.fromEntries(vcs.map((v) => [v, { username: 'svc', password: 'Grp#1', winUsername: 'wadm', winPassword: 'Win#1', vms: {} }])) }; for (let i = 0; i < 2000; i += 1) local.vcenters[vms[i].vcenterId].vms[vms[i].id] = { username: 'root', password: `Own#1${i}` }; seed({ local });
  const run = async () => { let last = performance.now(); let gap = 0; const h = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; }, 1); await new Promise((r) => { setTimeout(r, 20); }); gap = 0; last = performance.now(); const t0 = performance.now(); const rows = await VM.rows(); const ms = performance.now() - t0; gap = Math.max(gap, performance.now() - last); clearInterval(h); return { n: rows.length, ms: Math.round(ms), gap: Math.round(gap) }; };
  VM._resetVmAdapterForTest(); const cold = await run(); const warm = await run(); const t1 = performance.now(); G.loadGpuGuestSettings(); const read = Math.round(performance.now() - t1); const t2 = performance.now(); VM.groupChoices({ corp: '', base: 'vm-linux' }); const pick = Math.round(performance.now() - t2);
  t.diagnostic(`8,000대: 처음 ${cold.ms}ms(가장 긴 멈춤 ${cold.gap}ms) · 바로 다시 ${warm.ms}ms(${warm.gap}ms) · 그중 설정 파일 읽기 한 번 ${read}ms · 묶음 고르기 ${pick}ms`);
  assert.deepEqual([cold.n, warm.n], [8000, 8000]); assert.ok(warm.ms < 5000 && cold.ms < 10_000, `너무 느리다 — ${JSON.stringify({ cold, warm })}`);
});

test('⑯-2 저장된 비밀번호의 맞음 · 틀림이 판정에 드러나지 않는다 — 본인 OTP 전의 답(dryRun)이 글자까지 같다(반증 SEC-2 · SECV-6)', async () => {
  world([vm('vcA', 1), vm('vcA', 2, { powerState: 'POWERED_OFF' }), vm('vcE', 3)], { vcs: ['vcA'], sites: { vcE: 'edge1' } }); const off = 'vcA:vm-2';
  seed({ local: { vcenters: { vcA: { username: 'svc', password: 'Grp#1', vms: { [A]: { username: 'root', password: 'Own#1' }, [off]: { username: 'root', password: 'Own#1' } } } } }, copies: { edge1: { vcenters: { vcE: { username: 'svc', password: 'Edge#1' } } } } });
  const dry = async (f) => JSON.stringify([await f('New#2'), await f('Bad#9')]);   // 틀린 값끼리는 같다
  const ask = async (f, right) => { const [a, b] = [JSON.stringify(await f(right)), JSON.stringify(await f('Bad#9'))]; assert.equal(a, b, `맞는 값과 틀린 값의 답이 다르다: ${a.slice(0, 200)} ≠ ${b.slice(0, 200)}`); assert.equal(await dry(f), JSON.stringify([JSON.parse(b), JSON.parse(b)])); return JSON.parse(a); };
  const saveOwn = (id, extra = {}) => async (password) => VM.saveOwn({ id, expectAddr: (await row(id)).expectAddr, input: { auth: 'password', username: 'root', password }, dryRun: true, ...extra });
  const saveGrp = (groupId) => (password) => VM.saveGroup({ groupId, base: 'vm-linux', input: { auth: 'password', username: 'svc', password }, dryRun: true });
  assert.equal((await ask(saveOwn(A), 'Own#1')).ok, true); assert.equal((await ask(saveOwn(off), 'Own#1')).code, 'cannot-verify'); assert.equal((await ask(saveOwn(off, { verify: false }), 'Own#1')).ok, true);
  assert.match((await ask(saveGrp('vcE|linux'), 'Edge#1')).note, /확인할 수 없습니다/); await ask(saveGrp('vcA|linux'), 'Grp#1'); assert.deepEqual([sv.vcLogin, sv.guest.length], [0, 0], '판정은 로그인하지 않는다');
  // 가져오기의 미리보기(OTP 없음)도 — 행의 판정 · 까닭 · 건수가 글자까지 같다. 저장된 값과 같은지는 어디에서도 말하지 않는다
  const { planImport, publicRow } = await import('../src/keyvault/importPlan.js'); const name = (id) => row(id).then((r) => r.name); const [nA, nOff] = [await name(A), await name(off)]; const corpOf = async (id) => (await row(id)).corp === 'dca' ? '한국' : '폴란드'; const [cA, cE] = [await corpOf(A), await corpOf('vcE:vm-3')]; const [gA, gE] = [(await row(A)).group, (await row('vcE:vm-3')).group];
  const preview = (line) => async (password) => { const p = await planImport({ buf: Buffer.from(`corp,kind,scope,target,group,auth,username,password\n${line},${password}`), fileName: 'a.csv', options: { shared: true, overwrite: true } }); assert.equal(p.ok, true, p.reason); return { ok: p.rows[0].verdict !== 'skip', rows: p.rows.map(publicRow), counts: p.counts, kinds: p.kinds }; };
  for (const [line, right] of [[`${cA},vm-linux,target,${nA},,password,root`, 'Own#1'], [`${cA},vm-linux,target,${nOff},,password,root`, 'Own#1'], [`${cE},vm-linux,group,,${gE},password,svc`, 'Edge#1'], [`${cA},vm-linux,group,,${gA},password,svc`, 'Grp#1']]) { const r = await ask(preview(line), right); assert.equal(r.ok, true, `${line} — ${r.rows[0].reason}`); assert.ok(!JSON.stringify(r).includes(right)); }
  // 저장 방식이 평문이라 막힌 때도 같은 답이다
  VAULT.saveSecretsPolicy({ mode: 'plain', level: 1 }); try { await ask(saveOwn(A), 'Own#1'); await ask(saveGrp('vcA|linux'), 'Grp#1'); } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
});

test('⑰ 콘솔에 비밀이 없다', () => { const s = said.join('\n'); for (const v of [...SECRETS, 'enc$1$']) assert.ok(!s.includes(v), `콘솔에 비밀: ${v}`); });

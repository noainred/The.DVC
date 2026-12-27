// 키볼트 — 화면이 본 회차(keyvault/seen.js). 두 사람이 같은 묶음 · 같은 대상을 열어 두었거나 옛 화면이 그 사이 바꾼 뒤 늦게 누른 저장 · 지우기가, 본 적 없는 새 계정을 덮거나 지웠다(대조한 것은 계정 id · 고정된 열쇠 · 주소뿐이었다).
//   규칙: 비밀번호만 · 메모만 바뀌어도 다르다 · 같은 값을 다시 저장해도 새 회차다 · 회차는 무작위(서명 · 지문은 응답에 없다) · 회차가 없는 요청은 예전처럼 · 확인 로그인 사이에 바뀐 것도 막는다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';

process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const TG = await import('../src/keyvault/targets.js'); const V = await import('../src/keyvault/view.js'); const SEEN = await import('../src/keyvault/seen.js'); const X = await import('../src/keyvault/adapters/idrac.js'); X._setPokeForTest(() => {});
const CVP = await import('../src/cvp/registry.js'); const REG = await import('../src/idrac/registry.js'); const SR = await import('../src/idrac/scanRanges.js'); const BM = await import('../src/bmstor/registry.js'); const DC = await import('../src/datacenter/store.js'); const G = await import('../src/gpu/settings.js');
const A = await import('../src/keyvault/accounts.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), source: 'live', vcenters: [{ id: 'vcA', name: 'vCenter A', status: 'connected' }], vms: [{ id: 'vcA:vm-1', vcenterId: 'vcA', name: 'g1', powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING', guestOS: 'Rocky Linux 9 (64-bit)', ipAddress: '10.9.0.1' }] };
assert.equal(DC.addDatacenter({ id: 'dca', name: '한국' }).ok, true); assert.equal(DC.setVcenterDatacenter('vcA', 'dca').ok, true);

/* 가짜 SSH 서버(127.0.0.0/8) — during: 로그인을 받는 순간에 할 일 */
const H = { during: null, n: 0 }; const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password']); H.n += 1; H.during?.(); return x.accept(); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write('ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => { srv.listen(0, '0.0.0.0', r); }); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });

const SECRETS = ['One#1', 'Two#2', 'Mine#3', 'Old#0', 'Api#9'];
const scope = async (kind) => { V.invalidate(); const s = await V.buildScope({ corp: 'dca', kind }); const j = JSON.stringify(s); for (const x of SECRETS) assert.ok(!j.includes(x), `목록에 비밀 ${x}`); return s; };
const groupOf = async (kind, groupId) => (await scope(kind)).accounts.find((a) => a.level === 'group' && a.groupId === groupId); const open = async (ref) => { const t = await V.buildTarget(ref); assert.ok(!SECRETS.some((x) => JSON.stringify(t).includes(x))); return t; };
const put = (kind, groupId, seen, input, o = {}) => TG.saveGroupAccount({ corp: 'dca', kind, groupId, acct: seen?.acct || '', rev: seen?.rev, input: { auth: 'password', username: 'svc', ...input }, by: 'own', ...o });
const drop = (kind, groupId, seen, o = {}) => TG.removeGroupAccount({ corp: 'dca', kind, groupId, acct: seen.acct, rev: seen.rev, by: 'own', ...o });
const own = (t, input, o = {}) => TG.saveTargetAccount({ ref: t.ref, rev: t.rev, expectAddr: t.expectAddr, input: { auth: 'password', username: 'svc', ...input }, verify: false, by: 'own', ...o }); const dropOwn = (t, o = {}) => TG.removeTargetAccount({ ref: t.ref, rev: t.rev, expectAddr: t.expectAddr, by: 'own', ...o });

SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: '', password: '', enabled: false });
const gid = (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0].groupId; const slot = () => SR.getScanRangeRaw(gid.split('|')[0]);
const GROUPS = [
  ['베어메탈', 'bm-linux', 'vcA', () => { const x = ST.assignFor('vcA', 'linux'); const a = x && KS.accountById(x.account); return a ? `${a.username}/${a.password}` : ''; }, (password) => { const a = KS.accountById(ST.assignFor('vcA', 'linux').account); return KS.saveAccount({ ...a, password }, { by: 'x' }); }],
  ['VM', 'vm-linux', 'vcA|linux', () => { const c = G.loadGpuGuestSettings().vcenters.vcA; return c?.username ? `${c.username}/${c.password}` : ''; }, (password) => { const s = G.loadGpuGuestSettings(); s.vcenters.vcA.password = password; return G.saveGpuGuestSettings(s); }],
  ['iDRAC', 'idrac', gid, () => { const r = slot(); return r.username ? `${r.username}/${r.password}` : ''; }, (password) => { const r = slot(); return SR.saveScanRanges({ ...r, username: r.username, password }); }],
];

for (const [name, kind, groupId, now, elsewhere] of GROUPS) test(`S1 묶음(${name}) — 옛 창의 저장 · 지우기는 그 사이 바뀐 계정을 건드리지 않는다. 비밀번호만 · 메모만 · 옛 화면이 바꿨어도 같다`, async () => {
  let r = await put(kind, groupId, null, { password: 'One#1' }); assert.equal(r.ok, true, r.reason); const old = await groupOf(kind, groupId); assert.match(old.rev, /^[\w-]{16}$/); assert.equal((await groupOf(kind, groupId)).rev, old.rev, '바뀐 것이 없으면 같은 회차다');
  assert.equal((await TG.groupChoices({ corp: 'dca', kind })).groups.find((g) => g.groupId === groupId).rev, old.rev, '‘새 계정’ 창이 읽는 묶음 목록도 같은 회차다');
  r = await put(kind, groupId, old, { password: 'Two#2' }); assert.equal(r.ok, true, r.reason);   // 소유자 2
  for (const dryRun of [true, false]) { for (const x of [await put(kind, groupId, old, { password: 'Mine#3' }, { dryRun }), await put(kind, groupId, old, { note: '메모만' }, { dryRun }), await drop(kind, groupId, old, { dryRun })]) assert.deepEqual([x.ok, x.code, x.status], [false, 'moved', 409], JSON.stringify(x)); } assert.equal(now(), 'svc/Two#2');
  // 메모만 바뀌었다 · 같은 값을 다시 저장했다
  let s = await groupOf(kind, groupId); assert.notEqual(s.rev, old.rev); assert.equal((await put(kind, groupId, s, { note: '교대 2조' })).ok, true); assert.equal((await drop(kind, groupId, s)).code, 'moved'); s = await groupOf(kind, groupId); assert.equal((await put(kind, groupId, s, { password: 'Two#2' })).ok, true); assert.notEqual((await groupOf(kind, groupId)).rev, s.rev);
  // 옛 화면이 비밀번호를 바꿨다 → 막힌다. 회차가 없는 요청(다른 호출부)은 예전처럼 계정만 견준다
  s = await groupOf(kind, groupId); elsewhere('Old#0'); assert.equal(now(), 'svc/Old#0'); assert.equal((await put(kind, groupId, s, { password: 'Mine#3' })).code, 'moved'); assert.equal((await put(kind, groupId, { acct: s.acct }, { password: 'Mine#3' })).ok, true); assert.equal(now(), 'svc/Mine#3');
  s = await groupOf(kind, groupId); assert.equal((await drop(kind, groupId, s)).ok, true); assert.equal(now(), ''); assert.equal(await groupOf(kind, groupId), undefined);
  // 지운 뒤 다시 만든 계정도 옛 회차로는 지우지 못한다
  assert.equal((await put(kind, groupId, null, { password: 'One#1' })).ok, true); assert.equal((await drop(kind, groupId, { ...(await groupOf(kind, groupId)), rev: s.rev })).code, 'moved'); assert.equal((await drop(kind, groupId, await groupOf(kind, groupId))).ok, true);
});

const bm = BM.saveBmServer({ name: 'b1', host: '127.0.7.1', port: PORT, username: 'root', password: 'Old#0', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server.id; assert.equal(REG.addServer({ id: 'i1', name: 'i1', host: '10.70.0.1', username: 'svc', password: 'Old#0', datacenterId: 'dca' }).ok, true);
const cvp = CVP.saveServer({ name: 'cvp1', host: '10.91.0.1', authMode: 'password', username: 'svc', password: 'Old#0', agent: '', verifyTls: true, enabled: false, datacenterId: 'dca' }).id;
const TARGETS = [['베어메탈', `bm:${bm}`, () => BM.bmServerRawOf(bm).password], ['VM', 'vm:vcA:vm-1', () => G.loadGpuGuestSettings().vcenters?.vcA?.vms?.['vcA:vm-1']?.password || ''], ['iDRAC', 'idrac:i1', () => REG.loadRegistry().find((s) => s.id === 'i1').password], ['네트워크', `network:cvp.${cvp}`, () => CVP.getServerWithSecret(cvp).password]];
for (const [name, ref, now] of TARGETS) test(`S2 대상 전용(${name}) — 주소가 그대로여도 그 사이 바뀐 비밀번호 · 메모를 옛 창이 덮거나 지우지 못한다`, async () => {
  const t0 = await open(ref); assert.match(t0.rev, /^[\w-]{16}$/); assert.equal((await open(ref)).rev, t0.rev); let r = await own(t0, { password: 'One#1' }); assert.equal(r.ok, true, r.reason); assert.equal(now(), 'One#1');
  for (const dryRun of [true, false]) { const xs = [await own(t0, { password: 'Mine#3' }, { dryRun }), await own(t0, { note: 'x' }, { dryRun }), await dropOwn(t0, { dryRun })]; for (const x of xs) assert.deepEqual([x.ok, x.code, x.status], [false, 'moved', 409], JSON.stringify(x)); } assert.equal(now(), 'One#1');
  const t1 = await open(ref); assert.equal((await own(t1, { note: '교대' })).ok, true); assert.equal((await own(t1, { password: 'Mine#3' })).code, 'moved'); r = await own({ ...t1, rev: undefined, expectAddr: (await open(ref)).expectAddr }, { password: 'Two#2' }); assert.equal(r.ok, true, r.reason); assert.equal(now(), 'Two#2');
  // 같은 값을 다시 저장해도 새 회차 · 만료일 · 메모의 줄만 바뀌어도(다른 길로 적었다) 새 회차 · 지우는 요청이 기다리는 사이에 바뀌어도 지우지 않는다
  let t = await open(ref); assert.equal((await own(t, { password: 'Two#2' })).ok, true); assert.notEqual((await open(ref)).rev, t.rev); const place = A.targetPlace(ref); t = await open(ref); assert.equal(A.putMetas([{ place, note: '옆에서' }], { by: 'x' }).ok, true); assert.notEqual((await open(ref)).rev, t.rev);
  if (ref.startsWith('bm:')) { t = await open(ref); const p = dropOwn(t); A.putMetas([{ place, note: '사이' }], { by: 'x' }); assert.equal((await p).code, 'moved'); assert.equal(now(), 'Two#2'); }
});

test('S3 확인 로그인 사이에 메모만 · 비밀번호만 바뀌어도 저장하지 않는다 — 통한 로그인은 말한다(베어메탈 대상 · 묶음)', async () => {
  const ref = `bm:${bm}`; const other = async () => { const t = await V.buildTarget(ref); await own({ ...t }, { note: `사이 ${Date.now()}` }); }; let t = await open(ref); let p; H.during = () => { H.during = null; p = other(); };
  let r = await own(t, { password: 'Mine#3' }, { verify: true }); await p; assert.deepEqual([r.ok, r.code, r.verified?.ok], [false, 'moved', true], JSON.stringify(r)); assert.equal(BM.bmServerRawOf(bm).password, 'Two#2');
  // 묶음 — 물려받는 서버 한 대로 확인하는 동안 메모가 바뀌었다
  const m = BM.saveBmServer({ name: 'b2', host: '127.0.7.2', port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux' }).server.id; const raw = BM.bmServerRawOf(m); assert.equal(BM.setBmServersInherit([{ id: m, expectAddr: addrKey(raw.host, raw.port, raw.username), expectKey: BM.inheritKeyOf(raw), dc: 'dca' }], { by: 'own' }).done.length, 1);
  r = await put('bm-linux', 'vcA', null, { password: 'One#1' }, { verifyServerId: m }); assert.equal(r.ok, true, r.reason); let s = await groupOf('bm-linux', 'vcA'); H.during = () => { H.during = null; A.putMetas([{ place: A.groupPlace('bm', 'dca', 'bm-linux', 'vcA'), note: '사이' }], { by: 'x' }); };
  r = await put('bm-linux', 'vcA', s, { password: 'Mine#3' }, { verifyServerId: m }); const pw = () => KS.accountById(ST.assignFor('vcA', 'linux').account).password; assert.deepEqual([r.ok, r.code, r.verified?.ok, pw()], [false, 'moved', true, 'One#1'], JSON.stringify(r));
  // 지우기도 — 옮겨 갈 법인 단계 계정으로 한 대 확인하는 동안 메모가 바뀌었다: 떼지 않는다
  const up = KS.saveAccount({ name: 'up-acc', kind: 'os', corp: '', os: 'linux', username: 'up', password: 'One#1' }, { by: 'x' }).account.id; assert.equal(ST.setAssign('vcA', 'all', { account: up }).ok, true); const acct = ST.assignFor('vcA', 'linux').account; s = (await scope('bm-linux')).accounts.find((a) => a.level === 'group' && a.acct === acct);
  H.during = () => { H.during = null; A.putMetas([{ place: A.groupPlace('bm', 'dca', 'bm-linux', 'vcA'), note: '지우는 사이' }], { by: 'x' }); }; const n0 = H.n; r = await drop('bm-linux', 'vcA', s, { verifyServerId: m }); assert.deepEqual([r.ok, r.code, r.verified?.ok, H.n - n0, ST.assignFor('vcA', 'linux')?.account], [false, 'moved', true, 1, acct], JSON.stringify(r)); assert.ok(KS.accountById(acct));
  ST.setAssign('vcA', 'all', null); A.putMetas([{ place: A.groupPlace('bm', 'dca', 'bm-linux', 'vcA'), note: '사이' }], { by: 'x' });
  // 다시 읽고 누르면 저장된다
  s = await groupOf('bm-linux', 'vcA'); assert.equal(s.note, '사이'); assert.equal((await put('bm-linux', 'vcA', s, { password: 'Two#2' }, { verifyServerId: m })).ok, true); assert.equal(pw(), 'Two#2');
});

test('S4 OS 단계와 법인 단계에 계정이 함께 있으면 연 줄의 계정만 고치고 지운다', async () => {
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); const mk = (name, username) => KS.saveAccount({ name, kind: 'os', corp: '', os: 'linux', username, password: 'One#1' }, { by: 'x' }).account.id; const lin = mk('os-acc', 'oslv'); const all = mk('all-acc', 'corplv');
  assert.equal(ST.setAssign('vcA', 'linux', { account: lin }).ok, true); assert.equal(ST.setAssign('vcA', 'all', { account: all }).ok, true); const rows = async () => (await scope('bm-linux')).accounts.filter((a) => a.level === 'group'); let xs = await rows(); assert.deepEqual(xs.map((a) => a.acct).sort(), [lin, all].sort()); const pw = (id) => KS.accountById(id)?.password; const row = xs.find((a) => a.acct === all);
  let r = await put('bm-linux', 'vcA', row, { username: 'corplv', password: 'Mine#3' }, { dryRun: true }); if (r.code === 'need-verify') r = await put('bm-linux', 'vcA', row, { username: 'corplv', password: 'Mine#3' }, { verifyServerId: r.candidates[0].id }); else r = await put('bm-linux', 'vcA', row, { username: 'corplv', password: 'Mine#3' });
  assert.equal(r.ok, true, r.reason); assert.deepEqual([pw(all), pw(lin), KS.accountById(lin).username], ['Mine#3', 'One#1', 'oslv']); xs = await rows(); r = await drop('bm-linux', 'vcA', xs.find((a) => a.acct === all), { confirmLosing: true }); assert.equal(r.ok, true, r.reason); assert.deepEqual([ST.assignFor('vcA', 'all'), ST.assignFor('vcA', 'linux')?.account], [null, lin]);
});

/** 앞 시험이 이 묶음에 남긴 메모를 지운다(메모는 자리의 것이라 다른 화면에서 지정을 떼도 남는다). */
const cleanNotes = () => assert.equal(A.putMetas([null, ''].map((os) => ({ place: A.groupPlace('bm', 'dca', 'bm-linux', 'vcA', os) })), { by: 'x' }).ok, true);
test('S4-2 같은 계정이 OS 단계와 법인 단계에 다 걸려 있어도 연 줄만 고치고 지운다 — 다른 단계가 바뀐 것은 이 줄이 바뀐 것이 아니다', async () => {
  for (const order of ['법인 먼저', 'OS 먼저']) { cleanNotes();
    for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); const id = KS.saveAccount({ name: order === '법인 먼저' ? 'twice-corp' : 'twice-os', kind: 'os', corp: '', os: 'linux', username: 'both', password: 'One#1' }, { by: 'x' }).account.id; for (const l of ['linux', 'all']) assert.equal(ST.setAssign('vcA', l, { account: id }).ok, true);
    const rows = async () => (await scope('bm-linux')).accounts.filter((a) => a.level === 'group'); const pick = (xs, os) => xs.find((a) => a.os === os); let xs = await rows(); assert.deepEqual(xs.map((a) => [a.os, a.acct === id]).sort(), [['', true], ['linux', true]]); assert.notEqual(pick(xs, '').rev, pick(xs, 'linux').rev);
    const os = order === '법인 먼저' ? '' : 'linux'; const level = os || 'all'; const rest = os ? 'all' : 'linux'; let r = await put('bm-linux', 'vcA', pick(xs, os), { username: 'both', note: '메모만' }); assert.equal(r.ok, true, `${order} ${r.reason}`); xs = await rows(); assert.deepEqual([pick(xs, os).note, pick(xs, os ? '' : 'linux').note || ''], ['메모만', '']);
    assert.equal((await drop('bm-linux', 'vcA', { ...pick(xs, os), rev: 'AAAAAAAAAAAAAAAA' }, { dryRun: true })).code, 'moved'); r = await drop('bm-linux', 'vcA', pick(xs, os), { confirmLosing: true }); if (r.code === 'need-verify') r = await drop('bm-linux', 'vcA', pick(xs, os), { confirmLosing: true, verifyServerId: r.candidates[0].id }); assert.equal(r.ok, true, `${order} ${r.reason}`);
    assert.deepEqual([ST.assignFor('vcA', level), ST.assignFor('vcA', rest)?.account], [null, id], order); assert.ok(KS.accountById(id), '다른 단계가 쓰는 계정은 남는다');
  }
});
test('S4-2b 같은 계정을 두 단계가 다른 방식으로 쓰면 — 연 줄의 방식으로 저장한다(법인 단계 줄의 비밀번호만 바꿔도 OS 단계가 쓰는 키가 떨어져 나가지 않는다)', async () => {
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); const pem = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const k = KS.addKey({ name: 'two-ways', privateKey: pem, features: null }, { by: 'x' }); assert.equal(k.ok, true, k.reason);
  const id = KS.saveAccount({ name: 'two-ways', kind: 'os', corp: '', os: 'linux', username: 'both', password: 'One#1', keyRef: k.key.id }, { by: 'x' }).account.id; assert.equal(ST.setAssign('vcA', 'linux', { account: id }).ok, true); assert.equal(ST.setAssign('vcA', 'all', { account: id, auth: 'password' }).ok, true);
  const row = async (os) => (await scope('bm-linux')).accounts.find((a) => a.level === 'group' && a.os === os); assert.deepEqual([(await row('')).auth, (await row('linux')).auth], ['password', 'ssh-key']);
  const s = await row(''); let r = await put('bm-linux', 'vcA', s, { username: 'both', password: 'Two#2' }); if (r.code === 'need-verify') r = await put('bm-linux', 'vcA', s, { username: 'both', password: 'Two#2' }, { verifyServerId: r.candidates[0].id }); assert.equal(r.ok, true, r.reason);
  assert.deepEqual([KS.accountById(id).password, KS.accountById(id).keyRef, ST.assignFor('vcA', 'all').auth, ST.assignFor('vcA', 'linux').auth || ''], ['Two#2', k.key.id, 'password', '']);
});
test('S4-3 두 단계의 만료일 · 메모는 따로다 — 한 줄을 고치거나 지워도 다른 줄의 것이 남는다', async () => { cleanNotes();
  for (const x of ST.listAssign() || []) ST.setAssign(x.corp, x.level, null); const mk = (name, username) => KS.saveAccount({ name, kind: 'os', corp: '', os: 'linux', username, password: 'One#1' }, { by: 'x' }).account.id; const lin = mk('m-os', 'oslv'); const all = mk('m-all', 'corplv'); assert.equal(ST.setAssign('vcA', 'linux', { account: lin }).ok, true); assert.equal(ST.setAssign('vcA', 'all', { account: all }).ok, true);
  const row = async (os) => (await scope('bm-linux')).accounts.find((a) => a.level === 'group' && a.os === os); const end = Math.floor(Date.now() / 86_400_000) * 86_400_000 + 90 * 86_400_000; const day = new Date(end).toISOString().slice(0, 10); const save = async (os, input) => { const s = await row(os); let r = await put('bm-linux', 'vcA', s, { username: s.who, ...input }); if (r.code === 'need-verify') r = await put('bm-linux', 'vcA', s, { username: s.who, ...input }, { verifyServerId: r.candidates[0].id }); assert.equal(r.ok, true, r.reason); return r; };
  await save('linux', { expires: day, note: '6월에 바꿈' }); const kept = await row('linux'); assert.deepEqual([!!kept.expires, kept.note], [true, '6월에 바꿈']); assert.deepEqual([(await row('')).expires || null, (await row('')).note || ''], [null, ''], '법인 단계 줄이 남의 메모를 보이지 않는다');
  await save('', { password: 'Mine#3', expires: null, note: '' }); let now = await row('linux'); assert.deepEqual([now.expires, now.note, now.rev], [kept.expires, kept.note, kept.rev], '법인 단계 줄을 고쳤다 — OS 단계 줄은 그대로다'); await save('', { note: '법인 것' });
  const r = await drop('bm-linux', 'vcA', await row(''), { confirmLosing: true }); assert.equal(r.ok, true, r.reason); now = await row('linux'); assert.deepEqual([now.expires, now.note], [kept.expires, kept.note]); assert.equal(await row(''), undefined);
  assert.equal(ST.setAssign('vcA', 'all', { account: mk('m-all2', 'corplv') }).ok, true); assert.equal((await row('')).note || '', '', '지운 줄의 메모는 그 자리에 남지 않는다');
});

test('S5 회차는 무작위이고 서명은 밖으로 나가지 않는다 — 같은 비밀을 쓰는 두 자리도 다르고, 오래된 자리는 잊는다', async () => {
  const m = SEEN.markOf('svc', 'One#1'); assert.equal(m, SEEN.markOf('svc', 'One#1')); assert.notEqual(SEEN.revOf('a', m), SEEN.revOf('b', m)); const a = SEEN.revOf('a', m); assert.equal(SEEN.revOf('a', m), a); SEEN.renew('a'); assert.notEqual(SEEN.revOf('a', m), a); assert.equal(SEEN.revOf('a', ''), '');
  for (const ref of TARGETS.map((x) => x[1])) { const t = await V.buildTarget(ref); const mark = t[SEEN.SEEN]; assert.ok(mark, ref); assert.ok(!JSON.stringify(t).includes(mark)); assert.notEqual(t.rev, mark); }
  const b = SEEN.revOf('b', m); for (let i = 0; i < 19_990; i += 1) SEEN.revOf(`many-${i}`, m); assert.equal(SEEN.revOf('b', m), b, '쓰는 자리는 남는다'); for (let i = 0; i < 20_001; i += 1) SEEN.revOf(`more-${i}`, m); assert.notEqual(SEEN.revOf('b', m), b);
});

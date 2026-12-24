// 키볼트 단계 3 — 가져오기의 판정(importPlan) · 적용(importApply) · 접속 시험(importTest) · 양식(importTemplate). 규칙: 판정은 화면의 저장과 같은 함수 · 응답에 값 없음 · 전부 넣거나 전부 안 넣음 ·
//   여러 대상에 걸리는 계정은 한 대에 붙어 본 뒤에만 쓰임 · 거부된 계정은 다시 보내지 않음. 확인 로그인은 가짜 SSH 서버가 받은 것으로 센다. 설계 docs/design/key-vault/README.md §12.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';
import ExcelJS from 'exceljs';

process.env.DATA_SOURCE = 'live'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL; const DIR = process.env.CONFIG_DIR; const at = (f) => path.join(DIR, f);
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const PLAN = await import('../src/keyvault/importPlan.js'); const APPLY = await import('../src/keyvault/importApply.js'); const JOB = await import('../src/keyvault/importTest.js'); const TPL = await import('../src/keyvault/importTemplate.js'); const { parseVaultFile } = await import('../src/keyvault/importFile.js');
const A = await import('../src/keyvault/accounts.js'); const V = await import('../src/keyvault/view.js'); const OPS = await import('../src/keyvault/ops.js'); const ID = await import('../src/keyvault/adapters/idrac.js'); ID._setPokeForTest(() => {});
const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ST = await import('../src/sshaccess/state.js');
const REG = await import('../src/idrac/registry.js'); const CVP = await import('../src/cvp/registry.js'); const G = await import('../src/gpu/settings.js'); const DC = await import('../src/datacenter/store.js'); const { store } = await import('../src/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
DC.addDatacenter({ id: 'dca', name: '폴란드' }); DC.addDatacenter({ id: 'dcb', name: '한국' }); for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dca'], ['vcK', 'dcb']]) DC.setVcenterDatacenter(v, d);
fs.writeFileSync(at('vcenters.json'), JSON.stringify({ vcenters: ['vcA', 'vcB', 'vcK'].map((id) => ({ id, name: `vCenter ${id.slice(2)}`, host: 'http://127.0.0.1:9', username: 'a', password: 'b', enabled: true })) }));
const vm = (vc, name, guestOS) => ({ id: `${vc}:vm-${name}`, vcenterId: vc, name, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', guestOS, ipAddress: '10.9.1.7' });
store.snapshot = { ...store.get(), source: 'live', vcenters: ['vcA', 'vcB', 'vcK'].map((id) => ({ id, name: `vCenter ${id.slice(2)}`, status: 'connected' })), vms: [vm('vcA', 'pl-web-07', 'Rocky Linux 9 (64-bit)'), vm('vcB', 'pl-web-07', 'Rocky Linux 9 (64-bit)'), vm('vcA', 'pl-win-1', 'Microsoft Windows Server 2022 (64-bit)')] };
G.saveGpuGuestSettings({ enabled: true, vcenters: { vcA: { enabled: true }, vcB: { enabled: true } } });

/** 가짜 SSH 서버 — 루프백 주소마다 한 대. seen = ['주소 계정/비밀번호'] */
const H = { seen: [], ok: () => true }; const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { const ip = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password', 'publickey']); const cred = x.method === 'password' ? x.password : 'key'; if (x.method === 'password' || x.signature) H.seen.push(`${ip} ${x.username}/${cred}`); return H.ok(ip, x.username, cred) ? x.accept() : x.reject(['password', 'publickey']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write('ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });

const raw = (name) => BM.listBmServersRaw().find((s) => s.name === name); let n = 1;
const mk = (name, over = {}) => { n += 1; const r = BM.saveBmServer({ name, host: `127.0.2.${n}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...over }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (name, dc = 'dca') => { const s = raw(name); const r = BM.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s), dc }], { by: 'own' }); assert.equal(r.done.length, 1, JSON.stringify(r)); };
const uses = (name) => { const a = REFS.resolveOsAuth(raw(name), { feature: 'bm-usage' }); return !a.ok ? a.code : a.password || a.privateKey ? `${a.username}/${a.password || 'key'}` : 'none'; };
const HEAD = 'corp,kind,scope,target,group,auth,username,domain,password,key,token,expires,features,note'; const csv = (...lines) => Buffer.from([HEAD, ...lines].join('\n'));
const plan = (buf, options = {}, ack = []) => PLAN.planImport({ buf, fileName: 'a.csv', options, ack }); const row = (p, line) => p.rows.find((r) => r.line === line); const say = (p) => p.rows.map((r) => `${r.line}:${r.verdict}:${r.code}`);
const apply = async (buf, options = {}, ack = [], over = {}) => { const p = await plan(buf, options); return APPLY.applyImport({ buf, fileName: 'a.csv', options, ack, planSig: p.planSig, by: 'own', ...over }); };
const bytes = () => Object.fromEntries(['bm-storage.json', 'idrac.json', 'cvp-servers.json', 'gpu-guest.json'].map((f) => [f, fs.existsSync(at(f)) ? fs.readFileSync(at(f), 'latin1') : null]));
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
mk('pl-app-203'); mk('pl-app-204'); mk('pl-win-018', { os: 'windows', username: 'Administrator' }); mk('kr-gpu-007', { vcenterId: 'vcK' }); mk('kr-db-014', { vcenterId: 'vcK' });
for (const n of [114, 115]) { const r = REG.addServer({ id: `b${n}`, name: `pl-bmc-${n}`, host: `127.0.70.${n}`, username: 'root', password: `Bmc#Old${n}`, datacenterId: 'dca' }); assert.equal(r.ok, true, r.reason); }
CVP.saveServer({ name: 'kr-cvp-01', host: '127.0.91.1', authMode: 'token', token: 'tok-old', agent: '', verifyTls: true, enabled: false, datacenterId: 'dcb' });
const key = KS.addKey({ name: 'pl-collect-2026', privateKey: pem() }, { by: 'own' }); assert.equal(key.ok, true, key.reason);

test('I1 판정 — 시안의 표에 있는 줄들이 그 판정 · 그 까닭으로 나온다', async () => {
  const f = csv('폴란드,bm-linux,target,pl-app-203,,ssh-key,monitor,,,pl-collect-2026,,,"bm-usage, bm-storage",', '한국,network,target,kr-cvp-01,,token,,,,,Tok#1,2099-03-01,,CVP 서버', '폴란드,idrac,target,pl-bmc-115,,password,root,,calvin,,,,,', '폴란드,bm-windows,target,pl-win-018,,ssh-key,Administrator,,,pl-collect-2026,,,,', '한국,storage,target,kr-unity-01,,password,monitor,,Unity#1,,,,,',
    '폴란드,vm-linux,target,pl-web-07,,password,ops,,Web#1,,,,,', '한국,bm-linux,target,kr-gpu-007,,password,svc_gpu,,"Gpu#1 ",,,,,', '폴란드,bm-windows,target,pl-win-018,,domain,CORP\\svc_inv,,,,,,,', '폴란드,vm-linux,target,pl-web-07,vCenter B,password,ops,,Web#2,,,,,', '폴란드,bm-linux,all,,,password,mon,,Mon#1,,,,,');
  const p = await plan(f, { shared: true }); assert.equal(p.ok, true, p.reason);
  assert.deepEqual(p.rows.map((r) => r.verdict), ['new', 'same', 'same', 'skip', 'skip', 'skip', 'confirm', 'skip', 'new', 'confirm'], JSON.stringify(p.rows.map((r) => [r.verdict, r.reason])));
  assert.equal(row(p, 3).reason, '이미 있는 계정 — ‘값도 바꿉니다’ 가 꺼져 있음'); const p2 = await plan(f, { shared: true, overwrite: true }); assert.deepEqual([p2.rows[1].verdict, p2.rows[2].verdict], ['new', 'confirm']); assert.equal(row(p2, 4).reason, '제조사 기본값과 같은 계정 · 비밀번호 조합입니다 — 넣을 수는 있지만 바꾸기를 권합니다 · 지금 있는 계정의 값을 바꿉니다'); assert.equal(row(p, 5).reason, '이 구분은 SSH 키를 받지 않습니다(WinRM) — 비밀번호 또는 도메인 계정으로');
  assert.equal(row(p, 6).reason, '구분 ‘storage’ 가 목록에 없습니다 — 설정 › 키볼트 › 구분 관리에서 먼저 추가'); assert.equal(row(p, 7).reason, '이름이 같은 VM 이 vCenter 두 곳에 있습니다 — group 칸에 vCenter 이름을 적어 주세요'); assert.equal(row(p, 8).reason, '비밀번호 끝에 공백이 있습니다 — 맞으면 체크해서 넣기');
  assert.equal(row(p, 9).reason, '이 인증 방식에 필요한 값 칸(비밀번호)이 비어 있음'); assert.equal(row(p, 11).reason, '이 한 줄이 대상 2대에 걸립니다(같은 파일의 전용 계정 1대 포함) — 맞으면 체크해서 넣기. 적용 뒤 한 대 먼저 확인합니다');
  assert.deepEqual(p.counts, { new: 2, same: 2, confirm: 2, skip: 4, first: 0, direct: 0, memo: 0 }); assert.equal(p.kinds.reduce((a, k) => a + k.n, 0), 10); assert.equal(p.kinds.find((k) => k.key === '').n, 1);
  assert.equal((await plan(f)).rows[9].code, 'shared-off');
});

test('I2 응답의 행에는 값이 없다 — 잘못된 칸에 든 비밀번호도 되돌려주지 않는다. 저장된 값과 같은지도 말하지 않는다', async () => {
  const s = ['Sec#Pw1', 'Sec#Key2', 'Sec#Tok3', 'Sec#Both4', 'enc$1$abc', '-----BEGIN X']; const p = await plan(csv(`폴란드,bm-linux,target,pl-app-203,,password,mon,,${s[0]},,,,,`, `폴란드,bm-linux,target,pl-app-204,,ssh-key,mon,,,${s[1]},,,,`, `한국,network,target,kr-cvp-01,,token,,,,,${s[2]},,,`, `한국,bm-linux,target,kr-gpu-007,,,mon,,${s[3]},pl-collect-2026,,,,`, `한국,bm-linux,target,kr-db-014,,password,mon,,${s[4]},,,,,`, `폴란드,bm-linux,target,pl-app-204,,ssh-key,mon,,,${s[5]},,,,`), { overwrite: true });
  const out = JSON.stringify(p.rows.map(PLAN.publicRow)); for (const x of s) assert.ok(!out.includes(x), x); assert.ok(!JSON.stringify({ ...p, rows: 0 }).includes('Sec#')); assert.deepEqual(say(p), ['2:new:', '3:skip:key-missing', '4:new:', '5:skip:many-values', '6:skip:sealed-input', '7:skip:key-body']);
  assert.deepEqual(Object.keys(PLAN.publicRow(p.rows[0])).sort(), ['addr', 'auth', 'code', 'corp', 'corpName', 'group', 'kind', 'kindName', 'line', 'n', 'name', 'reason', 'scope', 'value', 'verdict', 'who']);
  const same = await plan(csv('한국,network,target,kr-cvp-01,,token,,,,,tok-old,,,'), { overwrite: true }); assert.deepEqual([same.rows[0].verdict, same.rows[0].reason], ['new', '지금 있는 계정의 값을 바꿉니다'], '값이 저장된 것과 같아도 다르다는 듯이 똑같이 말한다');
});

test('I3 모르는 것은 넣지 않는다 — 같은 자리 두 행 · 다른 법인 · 구분 불일치 · 엑셀 숫자 칸 · 빈 범위', async () => {
  const p = await plan(csv('폴란드,bm-linux,target,pl-app-203,,password,a,,A#1,,,,,', '폴란드,bm-linux,target,PL-APP-203,,password,b,,B#1,,,,,', '폴란드,bm-linux,target,kr-gpu-007,,password,a,,A#1,,,,,', '폴란드,bm-linux,target,pl-win-018,,password,a,,A#1,,,,,', '폴란드,vm-linux,,,vCenter A,password,a,,A#1,,,,,', '독일,bm-linux,target,x,,password,a,,A#1,,,,,', '폴란드,vm-linux,all,,,password,a,,A#1,,,,,', '폴란드,bm-linux,target,pl-app-204,,password,a,,A#1,,,,없는기능,', '폴란드,bm-linux,target,pl-app-204,,password,a,,A#1,,,2020-01-01,,', '폴란드,bm-linux,target,pl-app-204,,password,a,,A#1,,,2099/01/01,,', '폴란드,bm-linux,target,pl-app-204,,password,a,,A#1,,,,,x,y'), { shared: true });
  assert.deepEqual(say(p), ['2:skip:duplicate', '3:skip:duplicate', '4:skip:target-missing', '5:skip:kind-mismatch', '6:skip:bad-scope', '7:skip:bad-corp', '8:skip:not-yet', '9:skip:bad-features', '10:skip:expired', '11:skip:bad-date', '12:skip:extra-cells']); assert.match(row(p, 2).reason, /\(3행\)/); assert.match(row(p, 4).reason, /‘한국’ 에 있습니다/); assert.match(row(p, 5).reason, /‘베어메탈 Windows’/);
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('a'); ws.addRow(HEAD.split(',')); ws.addRow(['폴란드', 'bm-linux', 'target', 'pl-app-203', '', 'password', 'mon', '', 123456]); ws.addRow(['폴란드', 'bm-linux', 'target', 'pl-app-204', '', 'password', 'mon', '', new Date(Date.UTC(2026, 11, 16))]); ws.addRow(['한국', 'bm-linux', 'target', 'kr-gpu-007', '', 'password', 1001, '', 'Ok#1']);
  const x = await PLAN.planImport({ buf: Buffer.from(await wb.xlsx.writeBuffer()), fileName: 'a.xlsx' }); assert.deepEqual(x.rows.map((r) => [r.code, r.value.state]), [['cell-type', 'number'], ['cell-type', 'date'], ['cell-type', 'given']]); assert.equal(x.rows[0].reason, 'Excel 숫자 칸 — 앞자리 0 이 사라졌거나 지수 표기로 바뀌었을 수 있어 받지 않습니다. 텍스트 칸으로 바꿔 주세요'); assert.ok(!JSON.stringify(x.rows.map(PLAN.publicRow)).includes('123456'));
});

test('I4 허용 기능 칸 — 기능 · 기능 묶음을 이름으로도 받고, 비우면 올릴 때 고른 기본값', async () => {
  const ids = OPS.BM_FEATURES.map((f) => f.id); assert.deepEqual(PLAN.featuresOf('bm-usage, bm-storage'), { ok: true, list: ['bm-usage', 'bm-storage'] }); assert.deepEqual(PLAN.featuresOf('collect').list, ['bm-usage', 'bm-storage']); assert.deepEqual(PLAN.featuresOf('수집 전용; server-info').list, ids.filter((x) => ['bm-usage', 'bm-storage', 'server-info'].includes(x))); assert.deepEqual(PLAN.featuresOf('bm-usage bm-storage').list, ['bm-usage', 'bm-storage']); assert.equal(PLAN.featuresOf('bm-usage, xx').bad, 'xx');
  const p = await plan(csv('폴란드,bm-linux,target,pl-app-203,,password,mon,,A#1,,,,,', '폴란드,bm-linux,target,pl-app-204,,password,mon,,A#1,,,,bm-usage,', '폴란드,vm-linux,target,pl-web-07,vCenter A,password,ops,,A#1,,,,엉뚱한말,'), { features: ['bm-usage', 'bm-storage'] }); assert.deepEqual(p.rows.map((r) => r.item?.input.features), [['bm-usage', 'bm-storage'], ['bm-usage'], undefined], JSON.stringify(say(p)));
});

const MIX = () => csv('폴란드,bm-linux,target,pl-app-203,,password,mon,,Mix#Bm,,,2099-01-02,,DB 팀', '폴란드,vm-linux,target,pl-web-07,vCenter A,password,ops,,Mix#Vm,,,,,', '폴란드,idrac,target,pl-bmc-114,,password,root,,Mix#Id,,,,,', '한국,network,target,kr-cvp-01,,token,,,,,Mix#Tk,,,', '한국,bm-linux,all,,,password,kmon,,Mix#All,,,,,');
const rename = fs.renameSync; const failFor = (name, fn) => { fs.renameSync = (a, b) => { if (path.basename(String(b)) === name) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return rename(a, b); }; return Promise.resolve(fn()).finally(() => { fs.renameSync = rename; }); };
test('I5 적용 — 전부 넣거나 전부 안 넣는다: 어느 저장처가 실패해도 네 등록부와 키볼트가 그대로다. 미리보기와 다르면 넣지 않는다', async () => {
  const o = { shared: true, overwrite: true }; const B0 = bytes(); const kv = () => JSON.stringify([A.listHolds(), A.listImports(), A.listAccts().length]); const K0 = kv();
  for (const f of ['bm-storage.json', 'gpu-guest.json', 'idrac.json', 'cvp-servers.json']) { const r = await failFor(f, () => apply(MIX(), o, [6])); assert.equal(r.ok, false, f); assert.match(r.reason, /한 건도 넣지 않았습니다\.$/, r.reason); assert.deepEqual([bytes(), kv(), uses('pl-app-203')], [B0, K0, 'none'], f); }
  // 마지막(키볼트)이 실패해도 앞의 넷이 모두 돌아온다
  const sql = await import('../src/keyvault/db.js'); const h = sql.openVaultDb(); h.db.run('CREATE TRIGGER no_imp BEFORE INSERT ON kv_import BEGIN SELECT RAISE(ABORT, \'no\'); END'); try { const r = await apply(MIX(), o, [6]); assert.equal(r.ok, false); assert.match(r.reason, /한 건도 넣지 않았습니다\.$/); assert.deepEqual([bytes(), kv(), uses('pl-app-203')], [B0, K0, 'none']); } finally { h.db.run('DROP TRIGGER no_imp'); }
  const p = await plan(MIX(), o); assert.equal((await APPLY.applyImport({ buf: csv('한국,bm-linux,target,kr-gpu-007,,password,mon,,Z#1,,,,,'), planSig: p.planSig, options: o })).code, 'moved'); assert.equal((await APPLY.applyImport({ buf: MIX(), planSig: p.planSig, options: { ...o, overwrite: false } })).code, 'moved'); assert.equal((await APPLY.applyImport({ buf: MIX(), planSig: '', options: o })).code, 'moved');
  const dry = await apply(MIX(), o, [6], { dryRun: true }); assert.deepEqual([dry.ok, dry.n, bytes()], [true, 5, B0]);
  const r = await apply(MIX(), o, [6]); assert.deepEqual([r.ok, r.saved, r.held + r.direct], [true, 4, 1], r.reason); assert.equal(uses('pl-app-203'), 'mon/Mix#Bm'); assert.equal(G.loadGpuGuestSettings().vcenters.vcA.vms['vcA:vm-pl-web-07'].password, 'Mix#Vm'); assert.equal(REG.loadRegistryShared().find((s) => s.name === 'pl-bmc-114').password, 'Mix#Id'); assert.equal(CVP.getServerWithSecret(CVP.listServers()[0].id).token, 'Mix#Tk'); assert.ok(!JSON.stringify(r).includes('Mix#'));
  const t = (await V.buildScope({ corp: 'dca', kind: 'bm-linux' })).rows.find((x) => x.name === 'pl-app-203'); assert.deepEqual([new Date(t.expires).toISOString().slice(0, 10), t.note, t.state], ['2099-01-02', 'DB 팀', 'unverified'], '만료일 · 메모 · 미확인');
  const im = A.listImports()[0]; assert.deepEqual([im.by, im.file, im.total, im.kinds.find((k) => k.key === 'bm-linux').added], ['own', 'a.csv', 5, 2]); assert.ok(!/Mix#|pl-app-203|kmon/.test(JSON.stringify(im)), '이력에는 건수뿐'); assert.ok(!fs.readFileSync(at('keyvault.db')).includes('Mix#'));
});

test('I6 여러 대상에 걸리는 계정 — 바로 쓰게 될 서버가 있으면 대기, 한 대에 붙어 본 뒤에만 쓰이고 나머지를 승인한다', async () => {
  assert.deepEqual((A.listHolds() || []).map((h) => h.corpName), ['한국'], 'I5 의 한국 계정 — 승인을 기다리는 서버만 있어 아직 저장하지 않았다(AP-6)'); assert.equal(A.acctFor('dcb', 'bm-linux'), null); A.dropHolds(A.listHolds().map((h) => h.id), { by: 'own' });
  const [a1, a2] = ['pl-h1', 'pl-h2']; mk(a1); mk(a2); mk('pl-h3'); approve(a1); approve(a2); const buf = csv('폴란드,bm-linux,all,,,password,hmon,,Hold#1,,,,,'); const un = await apply(buf, { shared: true }); assert.equal(un.code, 'nothing', '체크하지 않은 ‘확인 필요’ 행은 들어가지 않는다');
  const r = await apply(buf, { shared: true }, [2]); assert.deepEqual([r.ok, r.saved, r.held], [true, 0, 1], r.reason); assert.equal(uses(a1), 'no-account', '대기는 접속에 쓰이지 않는다'); assert.equal(A.acctFor('dca', 'bm-linux'), null); const h = A.listHolds(); assert.equal(h.length, 1); assert.ok(!JSON.stringify(h).includes('Hold#1')); assert.equal(H.seen.length, 0, '적용은 로그인하지 않는다');
    H.ok = () => false; let j = await (await JOB.startTest({ by: 'own' })).finished; assert.deepEqual([H.seen.length, H.seen.filter((x) => x.includes('Hold#1')).length], [H.seen.length, 1], '거부되면 다른 서버에 보내지 않는다'); assert.equal(A.acctFor('dca', 'bm-linux'), null); assert.equal(A.listHolds()[0].why.includes('로그인하지 못해'), true); assert.equal(j.results.find((x) => x.name === '구분 전체').result, 'rejected');
  assert.equal(A.listHolds()[0].rejected, true); H.ok = () => true; const n0 = H.seen.length; assert.equal((await APPLY.releaseHold(A.listHolds()[0].id, { by: 'own' })).code, 'rejected'); assert.equal((await JOB.testable()).testable.holds, 0, '거부된 대기는 다시 시험하지 않는다'); assert.equal(H.seen.length, n0);
  const again = await apply(buf, { shared: true }, [2]); assert.equal(again.held, 1); assert.deepEqual(A.listHolds().map((x) => x.rejected), [false], '다시 가져오면 앞의 대기를 새 값이 대신한다'); mk('pl-late');   // 적용한 뒤에 등록한 서버 — 승인하지 않는다
  H.ok = (_ip, u, p) => u === 'hmon' && p === 'Hold#1'; const seen0 = H.seen.length; const rel = []; j = await (await JOB.startTest({ by: 'own', onRelease: (x) => rel.push(x) })).finished; assert.deepEqual([j.results.filter((x) => x.name === '구분 전체'), rel.map((x) => [x.hold.scope, x.ok, x.verified])], [[], [['all', true, true]]], `확인된 것은 결과에 싣지 않는다 ${JSON.stringify(j.results)}`); assert.ok(j.ok >= 1); assert.equal(A.listHolds().length, 0); assert.equal(rel.length, 1); assert.ok(H.seen.length - seen0 >= 1);
  assert.deepEqual([uses(a1), uses(a2), uses('pl-h3'), uses('pl-late')], ['hmon/Hold#1', 'hmon/Hold#1', 'hmon/Hold#1', 'none']);
});

test('I7 접속 시험 — 도메인 계정은 한 대에서 확인한 뒤 하나씩 · 거부된 대상은 다시 보내지 않고 닿지 않은 것만 남는다 · 멈추기', async () => {
  APPLY._resetImportForTest();   // 앞의 가져오기에서 아직 시험하지 않은 대상도 목록에 남는다(W-08)
  for (const h of A.listHolds()) A.dropHolds([h.id], { by: 'own' }); const names = Array.from({ length: 12 }, (_, i) => `pl-t${i}`); for (const x of names) mk(x, Number(x.slice(4)) < 7 ? { os: 'windows', username: 'Administrator' } : {});
  const buf = csv(...names.map((x, i) => i < 7 ? `폴란드,bm-windows,target,${x},,domain,CORP\\svc,,Job#1,,,,,` : `폴란드,bm-linux,target,${x},,password,u${i},,Job#1,,,,,`)); const r = await apply(buf); assert.deepEqual([r.ok, r.saved, r.held], [true, 5, 7], r.reason || JSON.stringify(say(await plan(buf))));
  let now = 0; let peak = 0; const sent = []; const testRef = async ({ ref }) => { const it = APPLY.lastImport().targets.find((x) => x.ref === ref); const dom = it.who.includes('\\'); if (dom) { now += 1; peak = Math.max(peak, now); } sent.push(it.name); await new Promise((f) => { setTimeout(f, 5); }); if (dom) now -= 1; return dom && ['pl-t2', 'pl-t3', 'pl-t4'].includes(it.name) ? { ok: false, kind: 'auth-rejected', reason: '거부' } : it.name === 'pl-t11' ? { ok: false, kind: 'connect', reason: '닿지 않음' } : { ok: true, server: it.name }; };
  JOB._setImportTestForTest({ testRef }); H.ok = () => true; const first = JOB.startTest({ by: 'own' }); assert.equal((await JOB.startTest({ by: 'b' })).code, 'running', '목록을 읽는 사이에 눌러도 하나만 돈다'); const j = await (await first).finished; assert.equal(peak, 1, '도메인 계정은 하나씩'); assert.deepEqual([j.total, j.done, j.running], [12, 12, false], JSON.stringify(j));
  // 저장 전 한 대(pl-t0) 확인 → 나머지 여섯을 하나씩: t1 통함 · t2 · t3 · t4 거부(세 번 잇따라) → t5 · t6 은 보내지 않는다. 나머지 다섯은 따로다(t11 만 닿지 않음)
  assert.deepEqual([j.ok, j.rejected, j.failed, j.skipped], [6, 3, 1, 2], JSON.stringify(j)); assert.deepEqual([sent.includes('pl-t5'), sent.includes('pl-t6'), j.tripped.length], [false, false, 1]); assert.ok(!JSON.stringify(j).includes('Job#1'));
  const left = (await JOB.testable()).testable; assert.deepEqual([left.targets, left.blocked, left.blockedNames], [1, 2, ['CORP\\svc']], '닿지 않은 하나만 다시 시험하고, 멈춘 계정의 둘은 따로 말한다');
  JOB._setImportTestForTest({ testRef: async () => { await new Promise((f) => { setTimeout(f, 20); }); return { ok: true }; } }); const more = csv(...names.slice(7).map((x, i) => `폴란드,bm-linux,target,${x},,password,v${i},,Job#2,,,,,`)); assert.equal((await apply(more, { overwrite: true })).saved, 5); const s2 = await JOB.startTest({ by: 'own' }); assert.equal(JOB.stopTest().ok, true); const j2 = await s2.finished; assert.ok(j2.done < j2.total, '멈추면 남은 대상에 보내지 않는다'); assert.equal(JOB.stopTest().code, 'not-running'); JOB._setImportTestForTest(null);
});

test('I8 대기의 끝 — 시한이 지나면 비밀이 지워지고, 기다리는 동안 묶음의 계정이 바뀌었으면 덮지 않는다', async () => {
  const buf = csv('폴란드,vm-linux,group,,vCenter B,password,gsvc,,Grp#1,,,,,'); const r = await apply(buf, { shared: true }, [2]); assert.equal(r.ok, true, r.reason); const h = A.listHolds(); assert.equal(h.length, 1, JSON.stringify([r, h])); assert.equal(h[0].group, 'vCenter B');
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcB: { username: 'someone', password: 'Else#1' } } }); const x = await APPLY.releaseHold(h[0].id, { by: 'own' }); assert.equal(x.ok, false); assert.match(x.reason, /바뀌었습니다/); assert.equal(G.loadGpuGuestSettings().vcenters.vcB.password, 'Else#1');
  const later = Date.now() + A.HOLD_MS + 1000; assert.deepEqual(A.listHolds({ now: later }), []); assert.deepEqual(A.purgeHolds({ now: later }), { ok: true, n: 1 }); assert.deepEqual(A.listHolds(), []); assert.equal(A.openHold(h[0].id).ok, false);
});

test('I8b 시한 지우기는 화면을 열지 않아도 한 시간마다 돈다 — 두 번 켜도 하나, 지울 것이 없으면 파일에 손대지 않는다', async () => {
  const buf = csv('폴란드,vm-linux,group,,vCenter B,password,gsvc,,Grp#2,,,,,'); const r = await apply(buf, { shared: true, overwrite: true }, [2], { now: Date.now() - A.HOLD_MS + 40 }); assert.deepEqual([r.ok, r.held], [true, 1], r.reason); assert.equal(A.listHolds({ now: 0 }).length, 1);
  A.startHoldPurge({ everyMs: 60 }); A.startHoldPurge({ everyMs: 1 }); try { await new Promise((f) => { setTimeout(f, 250); }); assert.deepEqual(A.listHolds({ now: 0 }), []); const f = path.join(DIR, 'keyvault.db'); const m = fs.statSync(f).mtimeMs; await new Promise((x) => { setTimeout(x, 200); }); assert.equal(fs.statSync(f).mtimeMs, m, '지울 것이 없으면 쓰지 않는다'); } finally { A._stopHoldPurgeForTest(); }
});

test('I9 양식 — 채운 양식은 계정 없는 대상만, 값 칸은 텍스트 서식이고, 값을 적어 그대로 올리면 같은 대상을 찾는다', async () => {
  for (const a of A.listAccts()) A.dropAcct(a.id); V.invalidate(); for (const x of ['pl-n1', 'pl-n2']) mk(x); const b = await TPL.blankTargets({ corp: 'dca', kind: 'bm-linux' }); assert.equal(b.ok, true, b.reason); const names = b.rows.map((r) => r[3]); assert.ok(names.includes('pl-n1') && names.includes('pl-n2') && !names.includes('pl-app-203') && !names.includes('kr-gpu-007'), names.join()); assert.equal((await TPL.blankTargets({ corp: 'x', kind: 'bm-linux' })).code, 'bad-corp'); assert.equal((await TPL.blankTargets({ corp: 'dca', kind: 'zz' })).code, 'kind-missing');
  const v = await TPL.blankTargets({ corp: 'dca', kind: 'vm-linux' }); assert.deepEqual(v.rows.map((r) => [r[3], r[4]]), [], '묶음 계정이 걸린 VM 은 빠진다'); const vw = await TPL.blankTargets({ corp: 'dca', kind: 'vm-windows' }); assert.deepEqual(vw.rows.map((r) => [r[3], r[4]]), [['pl-win-1', 'vCenter A']], 'VM 은 vCenter 이름까지');
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await TPL.templateXlsx([...b.rows, ...vw.rows])); const ws = wb.worksheets[0]; for (let i = 1; i <= 14; i += 1) assert.equal(ws.getRow(2).getCell(i).numFmt, '@'); ws.eachRow((row, i) => { if (i > 1) { row.getCell(6).value = 'password'; row.getCell(7).value = 'tuser'; row.getCell(9).value = '00123456789012345'; } });
  const p = await PLAN.planImport({ buf: Buffer.from(await wb.xlsx.writeBuffer()), fileName: 'a.xlsx' }); assert.deepEqual([p.counts.new, p.counts.skip], [b.rows.length + vw.rows.length, 0], JSON.stringify(p.rows.filter((r) => r.verdict !== 'new').map((r) => r.reason))); assert.equal(p.rows[0].item.input.password, '00123456789012345');
  const c = await parseVaultFile(Buffer.from(TPL.templateCsv(vw.rows)), { fileName: 'a.csv' }); assert.equal(c.ok, true); assert.equal(c.rows.length, 1); assert.equal((await parseVaultFile(Buffer.from(TPL.templateCsv()), { fileName: 'a.csv' })).ok, false, '빈 양식은 넣을 행이 없다');
});

test('I10 이미 있는 것은 켜야만 덮는다 · 다른 값 칸이 함께 차 있으면 받지 않는다 · 사용자 구분은 그 구분의 대상만 · 미리보기 뒤에 바꾼 선택은 다시 읽는다 · 승인만 남은 대기에는 비밀이 없다', async () => {
  for (const a of A.listAccts()) A.dropAcct(a.id); for (const h of A.listHolds() || []) A.dropHolds([h.id], { by: 'own' }); V.invalidate(); G.saveGpuGuestSettings({ enabled: true, vcenters: { vcB: { username: 'someone', password: 'Else#1' } } });
  const k = await OPS.saveKind({ create: true, input: { key: 'db-linux', name: 'DB 서버', base: 'bm-linux' }, by: 'own' }); assert.equal(k.ok, true, k.reason);
  const kr = csv('한국,bm-linux,all,,,password,kmon,,Kr#1,,,,,'); let r = await apply(kr, { shared: true }, [2]); assert.deepEqual([r.ok, r.direct, r.held], [true, 0, 1], r.reason || JSON.stringify(r)); assert.deepEqual([H.seen.filter((x) => x.includes('Kr#1')).length, A.acctFor('dcb', 'bm-linux')], [0, null], '승인을 기다리는 서버가 있으면 한 대에 붙어 보기 전에는 저장하지 않는다(AP-6)');
  let once = 0; H.ok = () => { once += 1; return once === 1; }; r = await APPLY.releaseHold(A.listHolds()[0].id, { by: 'own' }); H.ok = () => true; assert.deepEqual([r.ok, r.saved, r.verified, A.acctFor('dcb', 'bm-linux')?.username], [false, true, true, 'kmon'], '저장은 됐고 승인에서 멈췄다');
  const left = A.listHolds(); assert.deepEqual(left.map((h) => h.saved), [true], '서버 승인만 남았다'); const open = A.openHold(left[0].id); assert.equal(open.item.phase, 'approve'); assert.ok(!JSON.stringify(open.item).includes('Kr#1'), '저장한 뒤의 대기에는 비밀이 없다');
  const both = csv('한국,bm-linux,all,,,password,kmon,,Kr#2,,,,,', '폴란드,vm-linux,group,,vCenter B,password,gsvc,,Grp#3,,,,,', '폴란드,bm-linux,target,pl-n1,,password,a,,A#1,pl-collect-2026,,,,', '폴란드,db-linux,target,pl-n2,,password,a,,A#1,,,,,');
  assert.deepEqual(say(await plan(both, { shared: true })), ['2:same:exists', '3:same:exists', '4:skip:many-values', '5:skip:kind-mismatch']); assert.deepEqual((await plan(both, { shared: true, overwrite: true })).rows.map((x) => x.verdict), ['confirm', 'confirm', 'skip', 'skip']);
  const one = csv('폴란드,bm-linux,target,pl-n1,,password,a,,A#1,,,,,'); const p = await plan(one); assert.equal(p.counts.new, 1, JSON.stringify(say(p))); r = await APPLY.applyImport({ buf: one, options: { features: ['bm-usage'] }, planSig: p.planSig, by: 'own' }); assert.equal(r.code, 'moved'); assert.match(r.reason, /판정이 달라졌습니다/); assert.equal(uses('pl-n1'), 'none');
});

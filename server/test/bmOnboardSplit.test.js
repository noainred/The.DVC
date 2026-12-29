// 서버 등록(CSV) · 엣지 배포와 ‘이 서버만의 비밀번호’ — 주소를 바꾸는 행 · 엣지로 옮기는 행을 분석이 말하고, 옮기는 행은 따로 확인해야 적용한다 · 엣지 배포에서 이름만 바뀐 항목을 지웠다 다시 만들지 않는다 ·
//   배포 목록에 같은 주소의 다른 이름이 있으면 말한다 · 배포에서 뺄 때 원장의 근거로 말한다(2026-12-23 점검 store-3 · store-4 · use-2 · usev-1 · usev-2) · 옛 이름을 이어 쓴 새 서버가 옛 iDRAC 항목을 덮지 않는다 ·
//   난수로 바꾼 iDRAC 의 주소를 옮기는 행 · 로그인 이름이 같은 다른 공통 계정을 고른 행을 말한다(재점검 stq-1 · stqv-1 · stq-4). 실제 분석 · 적용 · 등록부 · 키볼트 · 원장.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'bmobsplit-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
let _srv = null; after(() => { _srv?.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRET = generateSecret();
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRET }, { username: 'sa', role: 'admin', scope: { vcenters: ['vcA'] } }] }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import('../src/bmstor/registry.js'); const IDR = await import('../src/idrac/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js'); const EA = await import('../src/bmusage/onboard/edgeApply.js');
const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const P = await import('../src/bmusage/onboard/importParse.js'); const A = await import('../src/bmusage/onboard/importAnalyze.js'); const ST = await import('../src/sshaccess/state.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }] }; const CORPS = store.snapshot.vcenters;

const SHARED = 'Shared#Common-1'; const OWN = 'Own#Line-1'; const ROT = 'Rotated#Idrac-1';
const acc = KS.saveAccount({ name: 'linux-common', kind: 'os', corp: '', os: 'linux', username: 'monitor', password: SHARED }, { by: 'own' }).account; const acc2 = KS.saveAccount({ name: 'linux-two', kind: 'os', corp: '', os: 'linux', username: 'svc2', password: 'Shared#Two' }, { by: 'own' }).account;
const idracAcc = KS.saveAccount({ name: 'idrac-common', kind: 'idrac', corp: '', username: 'root', password: 'Shared#Idrac' }, { by: 'own' }).account; assert.ok(acc && acc2 && idracAcc);
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
const rowOf = (o) => HDR.split(',').map((k) => o[k] ?? ({ corp: 'KR-SEL', collect_via: 'central', mounts: '/' })[k] ?? '').join(',');
const csv = (...rows) => `${[HDR, ...rows.map(rowOf)].join('\r\n')}\r\n`;
const D = await RUN.defaultOnboardDeps(); const edgeOf = (vc) => ({ agent: vc === 'vcB' ? 'edge-b' : 'edge-a', online: true });
const ctx = (over = {}) => RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf, rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...over }).ctx;
const analyze = async (text, over) => A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(text))).rows, ctx(over)).rows;
const codes = (r) => r.warnings.map((w) => w.code); const apply = (rows, over = {}) => RUN.applyOnboard(rows, { D, by: 'own', ...over });
const byName = (n) => BM.listBmServersRaw().find((s) => s.name === n); const byId = (id) => BM.bmServerRawOf(id);
let n = 0; const split = (over = {}) => { n += 1; const host = `10.6.0.${n}`; const r = BM.saveBmServer({ name: `srv${n}`, host, port: 22, username: 'monitor', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); const id = r.server.id;
  assert.equal(BM.setBmServerCredRef(id, acc.id, { expectAddr: addrKey(byId(id).host, 22, 'monitor') }).ok, true); line(id); return byId(id); };
const line = (id, password = OWN) => { const s = byId(id); const r = BM.putBmServerSplits([{ sid: id, acct: s.credRef, login: 'monitor', password, expectAddr: addrKey(s.host, s.port, s.username) }]); assert.equal(r.ok, true, JSON.stringify(r)); };
const rowFor = (s, over = {}) => ({ name: s.name, os_host: s.host, os_port: s.port, os_cred: 'linux-common', ...over });

test('store-4 — 이 서버만의 비밀번호로 붙는 서버의 주소 · 포트를 바꾸는 행은 줄 전용 경고를 낸다 · 다른 계정을 고른 행 · 이름만 바꾼 행 · 줄이 없는 서버에는 내지 않는다', async () => {
  const a = split(); const plain = BM.saveBmServer({ name: 'plain', host: '10.6.1.1', port: 22, username: 'monitor', password: 'x#1', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central' }).server;
  const want = async (o, yes, why) => { const [r] = await analyze(csv(o)); assert.notEqual(r.action, 'reject', `${why}: ${r.reason}`); assert.equal(codes(r).includes('os-split-moved'), yes, why); assert.ok(!r.needConfirm, why); return r; };
  const r = await want(rowFor(a, { os_host: '10.6.9.1' }), true, '주소'); assert.match(r.warnings.find((w) => w.code === 'os-split-moved').text, /이 서버만의 비밀번호를 지웁니다.*수집하지 않습니다/); assert.ok(codes(r).includes('address-moved'));
  const p = await want(rowFor(a, { os_port: 2222 }), true, '포트만'); assert.ok(!codes(p).includes('address-moved'), 'address-moved 의 범위는 넓히지 않는다');
  await want(rowFor(a, { os_host: '10.6.9.1', os_cred: '' }), true, '계정 칸을 비운 행'); await want(rowFor(a), false, '그대로'); await want(rowFor(a, { name: 'srv1-new' }), false, '이름만');
  await want(rowFor(a, { os_host: '10.6.9.1', os_cred: 'linux-two' }), false, '다른 계정을 고르면 그 계정으로 수집한다'); await want(rowFor(plain, { os_host: '10.6.9.2' }), false, '줄이 없는 서버');
  assert.equal(BM.setBmServerCredRef(a.id, acc2.id, { expectAddr: addrKey(a.host, 22, 'monitor') }).ok, true); await want(rowFor(a, { os_host: '10.6.9.1', os_cred: 'linux-two' }), false, '잠든 줄');
  assert.equal(BM.setBmServerCredRef(a.id, acc.id, { expectAddr: addrKey(a.host, 22, 'monitor') }).ok, true);
  // 위 단계에서 물려받는 서버 — 주소가 바뀌면 물려받기 승인도 풀려 다음 상태로는 줄이 쓰이지 않는다. 그래도 지금 쓰던 비밀번호를 잃는 것이므로 말한다
  assert.equal(ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true); const inh = BM.saveBmServer({ name: 'inh', host: '10.6.1.3', port: 22, username: 'monitor', password: '', os: 'linux', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central' }).server;
  assert.equal(BM.setBmServerInherit(inh.id, { on: true, expectAddr: addrKey('10.6.1.3', 22, 'monitor'), by: 'own' }).ok, true); assert.equal(BM.putBmServerSplits([{ sid: inh.id, acct: acc.id, login: 'monitor', password: OWN, expectAddr: addrKey('10.6.1.3', 22, 'monitor') }]).ok, true); assert.equal(D.REFS.splitUse(byId(inh.id)), 'used', '전제');
  await want(rowFor(byId(inh.id), { os_host: '10.6.9.3', os_cred: '' }), true, '물려받는 서버');
  // 말한 대로 된다 — 값이 비고 접속하지 않는다
  const rows = await analyze(csv(rowFor(a, { os_host: '10.6.9.1' }))); assert.equal(apply(rows).ok, true); assert.equal(byId(a.id).host, '10.6.9.1'); assert.equal(byId(a.id).split.password, ''); assert.equal(D.REFS.resolveOsAuth(byId(a.id), { peek: true }).code, 'split-missing');
});

test('store-3 · use-2 — 엣지로 옮기는 행은 이 서버만의 비밀번호를 말하고 따로 확인해야 적용한다 · 확인하지 않은 행만 건너뛰고 까닭을 말한다 · 배포 행에 비밀도 새 칸도 없다', async () => {
  const a = split(); const b = split(); const plain = BM.saveBmServer({ name: 'mv-plain', host: '10.6.1.9', port: 22, username: 'monitor', password: 'x#1', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central' }).server;
  const text = csv(rowFor(a, { collect_via: 'edge' }), rowFor(b, { collect_via: 'edge' }), rowFor(plain, { collect_via: 'edge' }), { name: 'brand-new', os_host: '10.6.1.10', os_cred: 'linux-common', collect_via: 'edge' });
  const rows = await analyze(text); assert.deepEqual(rows.map((r) => codes(r).includes('os-split-edge')), [true, true, false, false]); assert.deepEqual(rows.map((r) => !!r.needConfirm), [true, true, false, false]); assert.ok(!codes(rows[0]).includes('os-split-moved'));
  const w = rows[0].warnings.find((x) => x.code === 'os-split-edge').text; assert.match(w, /이 서버만의 비밀번호/); assert.match(w, /엣지에는/); assert.match(w, /엣지 회차/); assert.ok(!JSON.stringify(rows).includes(OWN) && !w.includes('`'));
  assert.deepEqual((await analyze(csv(rowFor(a, { collect_via: 'edge', os_host: '10.6.9.77' })))).map((r) => [codes(r).includes('os-split-edge'), codes(r).includes('os-split-moved'), !!r.needConfirm]), [[true, false, true]], '주소를 함께 바꿔 옮겨도 확인한다(중앙의 값은 지워진다)');
  const r = apply(rows, { confirmed: new Set([rows[1].line]) }); assert.equal(r.ok, true); assert.equal(r.applied.edge, 3); assert.equal(r.applied.removed, 2); assert.equal(r.applied.unconfirmed, 1); assert.deepEqual(r.unconfirmedRows.map((x) => [x.line, x.name]), [[rows[0].line, a.name]]); assert.match(r.unconfirmedRows[0].reason, /확인/);
  assert.equal(byId(a.id).split.password, OWN, '확인하지 않은 서버는 중앙에 그대로'); assert.equal(byId(b.id), null); assert.equal(byName('mv-plain'), undefined);
  const dep = ED.edgeRowsFor('edge-a'); assert.deepEqual(dep.map((x) => x.name).sort(), [b.name, 'brand-new', 'mv-plain'].sort()); const file = fs.readFileSync(path.join(DIR, 'bm-onboard-edge.json'), 'utf8'); for (const v of [OWN, SHARED, 'split']) assert.ok(!file.includes(v), v);
  assert.deepEqual(Object.keys(dep[0]).sort(), Object.keys(A.edgeRowFromPlan({})).sort(), '배포 행의 칸은 그대로다(옛 엣지가 읽는다)');
  // 전부 확인하지 않으면 쓸 것이 없다(스냅샷도 뜨지 않는다)
  const again = await analyze(csv(rowFor(a, { collect_via: 'edge' }))); const no = apply(again); assert.equal(no.ok, true); assert.equal(no.nothing, true); assert.equal(no.applied.unconfirmed, 1); assert.equal(byId(a.id).split.password, OWN);
});

const api = async () => {
  if (!_srv) {
    const express = (await import('express')).default; const { registerBmOnboard } = await import('../src/routes/api/bmOnboard.js'); const r = express.Router(); registerBmOnboard(r, { edgeOfFactory: async () => edgeOf, currentTargets: async () => ({ targets: [], skipped: [] }), listEdgeBmUsage: async () => [] });
    const app = express(); app.use(express.json({ limit: '4mb' })); app.use((req, _s, next) => { const u = req.headers['x-u']; req.user = { username: u, role: 'admin', scope: u === 'sa' ? { vcenters: ['vcA'] } : null }; next(); }); app.use('/api', r); _srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  }
  return async (u, method, p, body) => { const r = await fetch(`http://127.0.0.1:${_srv.address().port}/api/tools/bm-usage/onboard/${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const txt = await r.text(); return { s: r.status, j: JSON.parse(txt), txt }; };
};
let _codes = null; const otp = async () => { if (!_codes) { const left = 30_000 - (Date.now() % 30_000); if (left < 12_000) await new Promise((r) => setTimeout(r, left + 50)); const c = Math.floor(Date.now() / 30_000); _codes = [c - 1, c, c + 1].map((counter) => generateToken(SECRET, { counter })); } return _codes.shift(); };

test('store-3 라우트 — 분석이 확인할 행을 알려 주고, 확인한 행 번호를 받은 만큼만 적용한다 · 확인하지 않은 행 때문에 1회용 OTP 를 쓰지 않는다 · 이상한 번호는 확인이 아니다', async () => {
  const call = await api(); const a = split(); const data = Buffer.from(csv(rowFor(a, { collect_via: 'edge' }))).toString('base64');
  const an = await call('own', 'POST', 'analyze', { fileName: 'o.csv', data }); assert.equal(an.s, 200, an.txt); assert.equal(an.j.rows[0].needConfirm, true); assert.equal(an.j.rows[0].plan, undefined); const ln = an.j.rows[0].line; assert.ok(codes(an.j.rows[0]).includes('needs-owner'), '전제 — 묶는 행이라 OTP 를 묻는다');
  for (const confirm of [undefined, [], [ln + 1], 'x', [String(ln)], [{ a: 1 }], { [ln]: true }]) { const r = await call('own', 'POST', 'apply', { fileName: 'o.csv', data, sig: an.j.sig, ...(confirm === undefined ? {} : { confirm }) }); assert.equal(r.s, 200, `${JSON.stringify(confirm)} ${r.txt}`); assert.equal(r.j.applied.unconfirmed, 1); assert.match(r.j.unconfirmedRows[0].reason, /확인/); assert.ok(byId(a.id)); }
  assert.equal((await call('own', 'POST', 'apply', { fileName: 'o.csv', data, sig: an.j.sig, confirm: [ln] })).s, 403, '확인한 행이 묶음이면 OTP');
  // 그 행에 기존 등록을 내준 행도 함께 기다린다 — 그 행이 묶는 행이어도 넣지 않으므로 OTP 를 쓰지 않는다
  { const d2 = Buffer.from(csv(rowFor(a, { name: `${a.name}-old`, collect_via: 'edge' }), rowFor(a, { os_host: '10.6.8.8' }))).toString('base64'); const an2 = await call('own', 'POST', 'analyze', { fileName: 'o.csv', data: d2 }); assert.ok(codes(an2.j.rows[1]).includes('needs-owner') && codes(an2.j.rows[1]).includes('existing-yielded'), an2.txt); const r = await call('own', 'POST', 'apply', { fileName: 'o.csv', data: d2, sig: an2.j.sig }); assert.equal(r.s, 200, r.txt); assert.deepEqual([r.j.applied.unconfirmed, r.j.nothing, r.j.unconfirmedRows.map((x) => !!x.gave)], [2, true, [false, true]]); assert.equal(byId(a.id).name, a.name);
    assert.equal((await call('own', 'POST', 'apply', { fileName: 'o.csv', data: d2, sig: an2.j.sig, confirm: [an2.j.rows[0].line] })).s, 403, '넣는 행이면 묻는다'); }
  const ok = await call('own', 'POST', 'apply', { fileName: 'o.csv', data, sig: an.j.sig, confirm: [ln], otp: await otp() }); assert.equal(ok.s, 200, ok.txt); assert.equal(ok.j.applied.edge, 1); assert.equal(ok.j.applied.unconfirmed, undefined); assert.equal(byId(a.id), null); assert.ok(!ok.txt.includes(OWN));
});

const deployed = (rows) => rows.map((r) => A.edgeRowFromPlan({ corp: 'vcA', vc: 'vcA', mounts: ['/'], enabled: true, bindOk: true, ...r }, 'edge-a')); let sig = 0;
const edge = async (...rows) => { sig += 1; return EA.applyEdgeDeployment(deployed(rows), { sig: `sig-${sig}`, corps: CORPS, myCorps: ['vcA'] }); };
const osRow = (name, host, over = {}) => ({ name, osHost: host, osPort: 22, osCred: 'linux-common', ...over }); const idrOf = (nm) => IDR.loadRegistry().find((x) => x.name === nm); const names = () => BM.listBmServersRaw().filter((s) => s.host.startsWith('10.5.')).map((s) => s.name).sort();
const rotateIdrac = (nm) => { const d = idrOf(nm); const r = IDR.updateServer(d.id, { password: ROT }, { pwBy: IDR.PW_BY_ROTATE }); assert.equal(r.ok, true, JSON.stringify(r)); };

test('usev-1 엣지 — 이름만 바뀐 서버를 지웠다 다시 만들지 않는다: 같은 항목(id · 이 서버만의 비밀번호 · 일괄 변경한 iDRAC 비밀번호)이 새 이름으로 남고, 나중에 빼면 그때 지운다', async () => {
  const h = '10.5.0.1'; const i = '10.5.1.1'; const row = (name, over = {}) => ({ ...osRow(name, h, over), idracHost: i, idracCred: 'idrac-common', serviceTag: 'TAG0001' });
  assert.equal((await edge(row('mv1'), osRow('keep', '10.5.0.2'))).ok, true); const id = byName('mv1').id; line(id); rotateIdrac('mv1'); const iid = idrOf('mv1').id;
  // 중앙이 이름을 바꾸는 길 — 새 이름을 올리고(두 행), 옛 이름을 뺀다(한 행)
  const two = await edge(row('mv1'), osRow('keep', '10.5.0.2'), row('mv1-new')); assert.equal(two.ok, true); assert.deepEqual(two.rejects.map((x) => x.name), ['mv1-new']);
  const r = await edge(osRow('keep', '10.5.0.2'), row('mv1-new')); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.removed, 0); assert.deepEqual(names(), ['keep', 'mv1-new'], '이름이 바뀌었다');
  assert.equal(byName('mv1-new').id, id); assert.equal(byId(id).split.password, OWN, '이 서버만의 비밀번호가 남는다'); assert.equal(idrOf('mv1-new').id, iid); assert.equal(idrOf('mv1-new').password, ROT); assert.equal(idrOf('mv1'), undefined);
  // 다음 판 — 그대로 · 이 배포가 만든 항목으로 계속 본다(메모를 고칠 수 있고, 빼면 지운다)
  assert.equal((await edge(osRow('keep', '10.5.0.2'), row('mv1-new', { note: 'memo' }))).ok, true); assert.equal(byId(id).note, 'memo'); assert.equal(byId(id).split.password, OWN);
  const gone = await edge(osRow('keep', '10.5.0.2')); assert.equal(gone.ok, true); assert.equal(gone.removed, 2); assert.deepEqual(names(), ['keep']); assert.equal(idrOf('mv1-new'), undefined);
  assert.equal((await edge()).removed, 1); assert.deepEqual(names(), []);
});

test('usev-1 엣지 — 이름을 서로 바꾼 두 서버 · OS 와 iDRAC 중 하나만 남은 행 · 새 이름의 행을 엣지가 거부한 판에서도 이번 판이 가리키는 서버를 지우지 않는다', async () => {
  assert.equal((await edge(osRow('x', '10.5.0.11'), osRow('y', '10.5.0.12'))).ok, true); const x = byName('x').id; const y = byName('y').id; line(x); line(y, 'Own#Line-y');
  // 돌려 쓰기: x→z, y→x
  const r1 = await edge(osRow('z', '10.5.0.11'), osRow('y', '10.5.0.12')); assert.equal(r1.ok, true); assert.equal(byId(x).name, 'z'); assert.equal(byId(x).split.password, OWN);
  const r2 = await edge(osRow('z', '10.5.0.11'), osRow('x', '10.5.0.12')); assert.equal(r2.ok, true); assert.equal(byId(y).name, 'x'); assert.equal(byId(y).split.password, 'Own#Line-y'); assert.deepEqual(names(), ['x', 'z']);
  // 새 이름 + 엣지에 없는 공통 계정 — 그 행은 거부되지만 같은 주소의 서버를 지우지 않는다(이름이 그대로면 예전에도 지우지 않았다)
  const r3 = await edge(osRow('z2', '10.5.0.11', { osCred: 'no-such' }), osRow('x', '10.5.0.12')); assert.equal(r3.ok, true); assert.deepEqual(r3.rejects.map((q) => q.name), ['z2']); assert.equal(r3.removed, 0); assert.equal(byId(x)?.split.password, OWN);
  const r4 = await edge(osRow('z2', '10.5.0.11'), osRow('x', '10.5.0.12')); assert.equal(r4.ok, true); assert.equal(byId(x).name, 'z2'); assert.equal(byId(x).split.password, OWN);
  // 엣지에서 손으로 이름을 바꿔 둔 서버 + 같은 판에서 그 옛 이름을 새 서버가 쓴다 — 두 서버 모두 이 배포의 것으로 계속 보고, 빼면 지운다
  assert.equal(BM.saveBmServer({ ...byId(x), name: 'by-hand', password: '' }).ok, true); const r6 = await edge(osRow('z3', '10.5.0.11'), osRow('z2', '10.5.0.14'), osRow('x', '10.5.0.12')); assert.equal(r6.ok, true); assert.deepEqual([r6.removed, r6.rejects], [0, []]); assert.equal(byId(x).name, 'z3'); assert.equal(byId(x).split.password, OWN); assert.notEqual(byName('z2').id, x);
  const r7 = await edge(osRow('x', '10.5.0.12')); assert.equal(r7.removed, 2); assert.equal(byId(x), null); assert.deepEqual(names(), ['x']);
  // 이름을 맞바꾼 한 판 — 어느 쪽도 지우지 않는다(행이 가리키는 항목은 이번 판의 것이다)
  assert.equal((await edge(osRow('x', '10.5.0.12'), osRow('w', '10.5.0.15'))).ok, true); const w = byName('w').id; const r8 = await edge(osRow('w', '10.5.0.12'), osRow('x', '10.5.0.15')); assert.equal(r8.ok, true); assert.equal(r8.removed, 0); assert.ok(byId(y) && byId(w)); assert.equal((await edge()).removed, 2);
  // iDRAC 만 남기고 OS 를 뺀 새 이름 — iDRAC 은 이름을 바꾸고 OS 항목은 지운다
  assert.equal((await edge({ ...osRow('m', '10.5.0.13'), idracHost: '10.5.1.13', idracCred: 'idrac-common', serviceTag: 'TAG0013' })).ok, true); const mi = idrOf('m').id; rotateIdrac('m');
  const r5 = await edge({ name: 'm2', idracHost: '10.5.1.13', idracCred: 'idrac-common', serviceTag: 'TAG0013' }); assert.equal(r5.ok, true); assert.equal(r5.removed, 1); assert.deepEqual(names(), []); assert.equal(idrOf('m2').id, mi); assert.equal(idrOf('m2').password, ROT);
  assert.equal((await edge()).removed, 1); assert.equal(idrOf('m2'), undefined);
});

test('usev-1 분석 — 이름만 다른 행은 ‘변화 없음’ 이 아니라 이름이 바뀌는 갱신이다(OS · iDRAC) · 적용한 뒤 다시 올리면 변화 없음', async () => {
  const s = split(); const d = IDR.addServer({ id: 'NAMETAG', name: 'i-old', host: '10.5.2.1', username: 'root', password: 'p#1', serviceTag: 'NAMETAG', vcenterId: 'vcA' }); assert.equal(d.ok, true, JSON.stringify(d));
  const one = csv(rowFor(s, { name: 'os-new' }), { name: 'i-new', idrac_host: '10.5.2.1', service_tag: 'NAMETAG' }); const rows = await analyze(one); assert.deepEqual(rows.map((r) => [r.action, r.changes.includes('name')]), [['update', true], ['update', true]], JSON.stringify(rows.map((r) => r.reason)));
  assert.equal(apply(rows).ok, true); assert.equal(byId(s.id).name, 'os-new'); assert.equal(byId(s.id).split.password, OWN); assert.equal(idrOf('i-new').password, 'p#1'); assert.deepEqual((await analyze(one)).map((r) => [r.action, r.changes]), [['unchanged', []], ['unchanged', []]]);
});

test('usev-1 중앙 — 배포 목록에 같은 주소의 다른 이름이 있으면 말한다(iDRAC 도) · 다른 법인 엣지의 같은 사설 주소는 말하지 않는다 · 못 보는 법인의 이름은 드러내지 않는다', async () => {
  const put = (agent, row) => assert.equal(ED.applyEdgeChanges({ upserts: [{ agent, row: { mounts: ['/'], enabled: true, ...row } }] }, { by: 'own' }).ok, true);
  put('edge-a', { name: 'dep-os', corp: 'vcA', osHost: '10.5.3.1', osPort: 22, osCred: 'linux-common' }); put('edge-a', { name: 'dep-idrac', corp: 'vcA', idracHost: '10.5.3.2', idracCred: 'idrac-common' }); put('edge-b', { name: 'far', corp: 'vcB', osHost: '10.5.3.3', osPort: 22, osCred: 'linux-common' });
  const same = async (o, over) => { const [r] = await analyze(csv(o), over); assert.notEqual(r.action, 'reject', r.reason); return r.warnings.find((w) => w.code === (o.collect_via === 'central' ? 'edge-same-address-central' : 'edge-same-address'))?.text || ''; }; const os1 = (o = {}) => ({ name: 'dep-os-new', os_host: '10.5.3.1', os_cred: 'linux-common', collect_via: 'edge', ...o });
  const w = await same(os1()); assert.match(w, /dep-os/); assert.match(w, /적용한 뒤/); assert.match(await same(os1({ collect_via: 'central' })), /함께 엽니다.*dep-os/, '중앙 수집으로 올려도(같은 서버를 두 곳이 연다)'); assert.match(await same({ name: 'i2', idrac_host: 'https://10.5.3.2/', idrac_cred: 'idrac-common', collect_via: 'edge' }), /dep-idrac/);
  assert.equal(await same(os1({ name: 'dep-os' })), '', '같은 이름은 그 행의 갱신이다'); assert.equal(await same(os1({ os_port: 2222 })), '', '다른 포트'); assert.equal(await same(os1({ os_host: '10.5.3.3' })), '', '다른 법인 엣지의 같은 사설 주소');
  // 조회 범위 밖 법인의 행 — 같은 엣지가 여러 법인을 맡아도 이름을 드러내지 않는다
  put('edge-a', { name: 'secret-b', corp: 'vcB', osHost: '10.5.3.9', osPort: 22, osCred: 'linux-common' }); assert.match(await same(os1({ os_host: '10.5.3.9' })), /secret-b/); assert.equal(await same(os1({ os_host: '10.5.3.9' }), { fullScope: false, canView: (v) => v === 'vcA', canWrite: (v) => v === 'vcA' }), '');
});

test('usev-2 — 배포에서 뺄 행에 일괄 변경 원장의 근거를 싣는다(같은 법인 · 같은 주소의 바꾼 기록) · 못 읽으면 모름 · 뺀 답이 그 사실을 말한다', async () => {
  const call = await api(); const ago = Date.now() - 86_400_000; const { pwDb } = await import('../src/pwrotate/db.js');
  const list = async (u = 'own') => { const r = await call(u, 'GET', 'edge-rows'); assert.equal(r.s, 200, r.txt); return Object.fromEntries(r.j.agents.flatMap((a) => a.rows.map((x) => [x.name, x.rotated]))); };
  assert.equal((await list())['dep-os'], false, '원장을 쓴 적 없는 설치본 — 바꾼 기록 없음');
  const { pwDbFile } = await import('../src/pwrotate/db.js'); assert.ok(!fs.existsSync(pwDbFile()), '묻기만 했는데 원장 DB 를 만들지 않는다'); const db = await pwDb(); const led = (key, ip, corp, changed, kind = 'bm-linux') => db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, phase, changed_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', key, 'monitor', key, ip, corp, kind, changed ? 'verified' : 'planned', changed, ago);
  led('x:1', '10.5.3.1', 'vcA', ago); led('x:2', '10.5.3.3', 'vcA', ago); led('x:3', '10.5.3.9', 'vcB', null); led('idrac:9', '10.5.3.2', 'vcA', ago, 'idrac'); led('esxi:9', '10.5.3.5', 'vcA', ago, 'esxi'); led('idrac:8', '10.5.3.4', 'vcA', ago, 'idrac');
  for (const [name, h] of [['near-idrac', '10.5.3.4'], ['near-esxi', '10.5.3.5']]) assert.equal(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: { name, corp: 'vcA', osHost: h, osPort: 22, osCred: 'linux-common', mounts: ['/'], enabled: true } }] }, { by: 'own' }).ok, true);
  const now = await list(); assert.deepEqual([now['dep-os'], now.far, now['secret-b'], now['dep-idrac'], now['near-idrac'], now['near-esxi']], [true, false, false, false, false, false], '다른 법인의 같은 주소 · 아직 바꾸지 않은 예정 · iDRAC 기록은 근거가 아니다');
  const del = await call('own', 'DELETE', 'edge-rows?agent=edge-a&name=dep-os'); assert.equal(del.s, 200, del.txt); assert.equal(del.j.rotated, true); assert.match(del.j.note, /이 서버만의 비밀번호/); assert.match(del.j.note, /재검증/);
  const d2 = await call('own', 'DELETE', 'edge-rows?agent=edge-b&name=far'); assert.equal(d2.s, 200); assert.equal(d2.j.note, undefined); assert.equal(d2.j.rotated, false);
  const { rotatedOf } = await import('../src/bmusage/onboard/edgeRotated.js'); const q = await rotatedOf({ list: async () => { throw new Error('locked'); } }); assert.equal(q({ corp: 'vcA', osHost: '10.5.3.1' }), null, '못 읽으면 모름 — ‘기록 없음’ 이라고 하지 않는다'); assert.equal(q({ corp: 'vcA', idracHost: '10.5.3.2' }), false, 'iDRAC 만 있는 행에는 이 서버만의 비밀번호가 없다');
});

const idracRow = (name, host, over = {}) => ({ name, idracHost: host, idracCred: 'idrac-common', ...over }); const central = (name, host, over = {}) => ({ name, idrac_host: host, idrac_cred: 'idrac-common', ...over });
test('stq-1 엣지 — 태그 없는 iDRAC 의 이름을 바꾼 뒤 옛 이름을 새 서버가 써도 옛 항목(주소 · 일괄 변경한 비밀번호)을 덮지 않는다 · 새 항목은 겹치지 않는 번호로 만들고, 나중에 빼면 그것만 지운다(행 차례와 무관)', async () => {
  for (const [k, flip] of [['e1', false], ['e2', true]]) {
    const old = `10.5.4.${flip ? 11 : 1}`; const neu = `10.5.4.${flip ? 13 : 3}`; const order = (...r) => (flip ? r.reverse() : r);
    const mk = (name, h) => idracRow(name, h, osRow(name, h.replace('10.5.4.', '10.5.5.')));
    assert.equal((await edge(mk(k, old))).ok, true); const id = idrOf(k).id; assert.equal(id, k, '전제 — 태그가 없으면 번호가 등록할 때의 이름이다'); rotateIdrac(k); const osId = byName(k).id; line(osId);
    assert.equal((await edge(mk(`${k}-old`, old))).ok, true); assert.equal(idrOf(`${k}-old`).id, k, '전제 — 이름만 바뀐다');
    const r = await edge(...order(mk(`${k}-old`, old), mk(k, neu))); assert.equal(r.ok, true); assert.deepEqual([r.rejects, r.removed], [[], 0]);
    const o = idrOf(`${k}-old`); assert.deepEqual([o?.id, o?.host, o?.password, o?.pwBy], [id, `https://${old}`, ROT, IDR.PW_BY_ROTATE], '옛 서버의 항목이 그대로다'); const nw = idrOf(k); assert.deepEqual([nw?.host, nw?.password], [`https://${neu}`, 'Shared#Idrac']); assert.match(nw.id, /^onb_/); assert.equal(byId(osId).split.password, OWN);
    // ‘만든 항목’ 이 새 번호를 따라간다 — 새 서버를 빼면 새 항목만, 다시 넣고 옛 서버를 빼면 옛 항목만 지운다
    let g = await edge(mk(`${k}-old`, old)); assert.equal(g.removed, 2); assert.equal(idrOf(k), undefined); assert.equal(idrOf(`${k}-old`)?.password, ROT);
    assert.equal((await edge(...order(mk(`${k}-old`, old), mk(k, neu)))).ok, true); const nid = idrOf(k).id; assert.notEqual(nid, id);
    assert.equal((await edge(...order(mk(`${k}-old`, old), mk(k, neu)))).ok, true); assert.equal(idrOf(k).id, nid, '다시 받아도 같은 항목이다');
    g = await edge(mk(k, neu)); assert.equal(g.removed, 2); assert.equal(idrOf(`${k}-old`), undefined); assert.equal(idrOf(k)?.id, nid); assert.equal((await edge()).removed, 2); assert.equal(idrOf(k), undefined);
  }
});

test('stq-1 중앙 — 옛 이름의 새 서버는 신규다(iDRAC 만 · OS 와 함께) · 이름이 그대로인 항목의 주소를 고치는 행은 지금처럼 그 항목의 갱신 · 범위 밖 항목과 번호가 겹치면 말없이 막는다', async () => {
  assert.equal(apply(await analyze(csv(central('c1', '10.5.6.1')))).ok, true); rotateIdrac('c1'); assert.equal(idrOf('c1').id, 'c1');
  assert.equal(IDR.updateServer('c1', { name: 'c1-old' }).ok, true);   // iDRAC 화면에서 이름을 바꿨다
  for (const over of [{}, { os_host: '10.5.6.103', os_cred: 'linux-common' }]) { const [r] = await analyze(csv(central('c1', '10.5.6.3', over))); assert.deepEqual([r.action, r.idrac, r.plan.idrac.existing, r.changes], ['new', 'new', false, []], JSON.stringify(r)); }
  assert.equal(apply(await analyze(csv(central('c1', '10.5.6.3')))).ok, true); assert.deepEqual([idrOf('c1-old')?.host, idrOf('c1-old')?.password], ['https://10.5.6.1', ROT]); assert.deepEqual([idrOf('c1')?.host, idrOf('c1')?.password], ['https://10.5.6.3', 'Shared#Idrac']); assert.match(idrOf('c1').id, /^onb_/);
  const [mv] = await analyze(csv(central('c1', '10.5.6.4'))); assert.deepEqual([mv.action, mv.plan.idrac.existing, mv.plan.idrac.id], ['update', true, idrOf('c1').id]); assert.ok(mv.changes.includes('idrac_host'));
  // 조회 범위 밖 법인의 항목과 번호만 겹친다 — 신규처럼 보이되 적용하지 않는다(그 항목이 있다는 사실을 드러내지 않는다)
  assert.equal(IDR.updateServer('c1', { vcenterId: 'vcB' }).ok, true); const view = { fullScope: false, canView: (v) => v === 'vcA', canWrite: (v) => v === 'vcA' }; assert.equal(IDR.updateServer(idrOf('c1').id, { name: 'c1-new' }).ok, true);
  const rows = await analyze(csv(central('c1', '10.5.6.5')), view); assert.deepEqual([rows[0].action, rows[0].plan.hidden], ['new', true]); const no = apply(rows); assert.equal(no.nothing, true); assert.equal(no.applied.blocked, 1); assert.equal(idrOf('c1-old').password, ROT);
});

test('stqv-1 — 일괄 변경으로 바꾼 iDRAC 의 주소를 옮기며 공통 계정을 고른 행(엣지로 옮기는 행도)은 그 비밀번호를 덮는다고 말한다 · 덮는 규칙은 그대로다', async () => {
  assert.equal(apply(await analyze(csv(central('r1', '10.5.7.1'), central('r2', '10.5.7.2')))).ok, true); rotateIdrac('r1');
  const of = async (o) => { const [r] = await analyze(csv(o)); assert.notEqual(r.action, 'reject', r.reason); return codes(r).filter((c) => c.startsWith('idrac-rotated')); };
  assert.deepEqual(await of(central('r1', '10.5.7.9')), ['idrac-rotated-moved']); assert.deepEqual(await of(central('r1', '10.5.7.9', { collect_via: 'edge' })), ['idrac-rotated-moved-edge'], '엣지로 옮기며 주소도');
  assert.deepEqual(await of(central('r1', 'https://10.5.7.1/')), ['idrac-rotated-kept'], '같은 주소의 다른 표기'); assert.deepEqual(await of(central('r1', '10.5.7.1', { collect_via: 'edge' })), ['idrac-rotated-edge']); assert.deepEqual(await of(central('r1', '10.5.7.9', { idrac_cred: '' })), [], '공통 계정의 값으로 덮는 행이 아니다'); assert.deepEqual(await of(central('r2', '10.5.7.9')), [], '일괄 변경으로 바꾼 값이 아니다');
  const rows = await analyze(csv(central('r1', '10.5.7.9'))); const w = rows[0].warnings.find((x) => x.code === 'idrac-rotated-moved').text; assert.match(w, /공통 계정의 값으로 바꿉니다/); assert.match(w, /설정 › 보안 › 키볼트에서 이 장비의 ‘전용 계정 넣기’ 로 그 비밀번호를 넣으세요/); assert.ok(!w.includes('`') && !JSON.stringify(rows).includes(ROT));
  assert.equal(apply(rows).ok, true); assert.deepEqual([idrOf('r1').host, idrOf('r1').password, idrOf('r1').pwBy ?? ''], ['https://10.5.7.9', 'Shared#Idrac', ''], '말한 대로 된다'); assert.deepEqual(await of(central('r1', '10.5.7.10')), []);
});

test('stq-4 — 로그인 이름이 같은 다른 공통 계정으로 바꾸는 행은 이 서버만의 비밀번호가 쓰이지 않는다고 말한다(막지 않는다) · 이름이 다른 계정 · 키로 붙을 행 · 이미 그 계정인 행 · 원래 계정은 말하지 않는다', async () => {
  const { ed25519Key } = await import('./_sshKeyFixtures.js'); const k = KS.addKey({ name: 'k-other', privateKey: ed25519Key().pem }, { by: 'own' }); assert.equal(k.ok, true, k.reason); const three = KS.saveAccount({ name: 'linux-three', kind: 'os', corp: '', os: 'linux', username: 'Monitor', password: 'Shared#Three' }, { by: 'own' }).account; assert.ok(KS.saveAccount({ name: 'linux-keyed', kind: 'os', corp: '', os: 'linux', username: 'monitor', password: 'Shared#Four', keyRef: k.key.id }, { by: 'own' }).ok);
  const a = split(); const plain = BM.saveBmServer({ name: 'plain4', host: '10.6.1.40', port: 22, username: 'monitor', password: 'x#1', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central' }).server;
  const of = async (o) => { const [r] = await analyze(csv(o)); assert.notEqual(r.action, 'reject', r.reason); assert.ok(!r.needConfirm); return r.warnings.find((w) => w.code === 'os-split-other')?.text || ''; };
  const w = await of(rowFor(a, { os_cred: 'linux-three' })); assert.match(w, /이 서버만의 비밀번호/); assert.match(w, /붙지 못할 수 있습니다/); assert.ok(!w.includes('`') && !w.includes(OWN)); assert.notEqual(await of(rowFor(a, { os_cred: 'linux-three', os_host: '10.6.9.40' })), '', '주소를 함께 바꿔도'); assert.notEqual(await of(rowFor(a, { os_cred: 'linux-keyed', os_key: 'password' })), '', '비밀번호 고정이면 비밀번호가 나간다');
  for (const [o, why] of [[rowFor(a), '원래 계정'], [rowFor(a, { os_cred: 'linux-two' }), '이름이 다르다'], [rowFor(a, { os_cred: 'linux-keyed' }), '계정의 기본 키로 붙는다'], [rowFor(a, { os_cred: 'linux-three', os_key: 'k-other' }), '고른 키로 붙는다'], [rowFor(a, { os_cred: '' }), '계정 칸을 비운 행'], [rowFor(plain, { os_cred: 'linux-three' }), '줄이 없는 서버']]) assert.equal(await of(o), '', why);
  const rows = await analyze(csv(rowFor(a, { os_cred: 'linux-three' }))); assert.equal(apply(rows).ok, true); assert.equal(byId(a.id).credRef, three.id); assert.equal(byId(a.id).split.password, OWN, '막지도 지우지도 않는다'); assert.equal(await of(rowFor(a, { os_cred: 'linux-three' })), '', '이미 그 계정이다 — 같은 파일을 다시 올릴 때마다 말하지 않는다'); assert.equal(await of(rowFor(a)), '', '원래 계정으로 되돌리면 그 비밀번호를 다시 쓴다');
  assert.equal(BM.setBmServerKeyRef(a.id, k.key.id, { expectAddr: addrKey(a.host, 22, 'monitor') }).ok, true); assert.notEqual(await of(rowFor(a, { os_cred: 'linux-three', os_key: 'password' })), '', '계정은 그대로여도 키로 붙던 서버가 비밀번호로 바뀐다');
});

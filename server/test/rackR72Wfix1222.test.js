// 랙 실장도 — 2026-12-22 72회차 W 축(화면 · 시험) R72W-2 · 4 의 서버 쪽 회귀와 R72W-5(71회차가 바꾼 줄의 시험 공백). 화면 쪽은 web rackR72Wfix1222.
//   R72W-2(71회차가 만든 것): 막은 서버가 엣지로 옮기는 중이면 등록 목록에 없는데 '그 서버의 키 · 계정을 먼저 바꾸세요' 라고 시켰다.
//   R72W-4: 저장 자리의 이름이 내부 낱말(bmstor)로 나왔고, 저장하지 못한 서버가 있어도 회차는 전부 '변경됨' 뿐이었으며, 재검증이 그 메모를 지웠다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const S = '../src';
const { ed25519Key } = await import('./_sshKeyFixtures.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr72w-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcC', name: 'KR-CENTRAL', host: 'c.invalid' }, { id: 'vcF', name: 'KR-FAB', host: 'f.invalid' }] }));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const IDR = await import(`${S}/idrac/registry.js`); const BM = await import(`${S}/bmstor/registry.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`); const REFS = await import(`${S}/bmusage/onboard/refs.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`); const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const O = await import(`${S}/pwrotate/ops.js`); const R = await import(`${S}/pwrotate/runner.js`); const X = await import(`${S}/pwrotate/exec.js`);
const CI = await import(`${S}/pwrotate/chIdrac.js`); const St = await import(`${S}/pwrotate/settings.js`); const Lg = await import(`${S}/pwrotate/ledger.js`);
const C = await import(`${S}/pwrotate/credsync.js`); const { pwDb } = await import(`${S}/pwrotate/db.js`);
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0 });
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const HOLD_FILE = path.join(tmp, HOLD.HOLD_FILE_NAME);
const it = (id) => IDR.loadRegistry().find((x) => x.id === id);
const osOf = (id) => BM.listBmServersRaw().find((x) => x.id === id);
const addI = (id, host, o = {}) => { const r = IDR.addServer({ id, name: id, host, username: 'root', password: 'OLD-1', ...o }); assert.equal(r.ok, true, r.reason); return id; };
const addB = (name, host, o = {}) => { const r = BM.saveBmServer({ name, host, username: 'root', password: 'OLD-1', mounts: ['/'], vcenterId: 'vcC', bindApproved: true, ...o }); assert.equal(r.ok, true, r.reason); return r.server.id; };
/** 엣지로 옮기는 중 — 온보딩 적용(onboardRun)이 하는 두 걸음 그대로: 보관에 더하고 등록부에서 뺀다. */
const move = ({ idrac = null, os: o = null }) => {
  const name = idrac ? it(idrac).name : osOf(o).name;
  assert.equal(HOLD.addHold([{ name, corp: 'vcC', agent: 'edge-a', os: o ? osOf(o) : null, idrac: idrac ? it(idrac) : null }], { by: 't' }).ok, true);
  if (idrac) assert.equal(IDR.removeServersBatch([idrac]).ok, true);
  if (o) assert.equal(BM.applyBmServerBatch([], { removeIds: [o] }).ok, true);
  return name;
};
const back = (name) => { const r = HOLD.restoreHeld(name, { ED, BM, IDR }); assert.equal(r.ok, true, JSON.stringify(r)); };
const rowI = (id, host) => ({ key: `idrac:${id}`, channel: 'idrac', host, port: 0 });
const rowB = (id, host, port = 22, o = {}) => ({ key: `bm:${id}`, channel: 'ssh', family: 'linux', host, port, ...o });
/** 회차 하나(단일 비밀번호)를 만들고 주어진 대상이 새 값으로 검증된 것으로 원장에 적는다. */
async function verifiedOp(name, kind, list, value) {
  const rows = list.map((t, i) => ({ key: t.key, kind: kind === 'idrac' ? 'idrac' : 'bm-linux', family: kind === 'idrac' ? 'device' : 'linux', channel: t.channel, noChannel: '', name: `n${i}`, hostName: `n${i}`, ip: t.host, port: t.port, corp: 'vcC', corpName: 'x', vcenterId: 'vcC', exec: 'local', account: 'root' }));
  const op = await O.createOp({ campaign: name, kind, method: 'single', singleScope: 'all', candidates: ['OLD-1'], accounts: { device: 'root', linuxLogin: ['root'] }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
  for (const t of list.filter((x) => x.ok !== false)) {
    await Lg.planValues(op.id, name, [{ key: t.key, account: 'root', value, name: t.key, ip: '', corp: 'vcC', kind: 'x' }], { by: 'alice' });
    await Lg.markSent(op.id, t.key, 'root'); assert.equal((await Lg.commitVerified(op.id, name, t.key, 'root', {})).ok, true);
  }
  return op.id;
}
const acct = (name, kind, password) => { const r = KS.saveAccount({ name, kind, username: 'root', password }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };

const SSH = await import(`${S}/sshaccess/service.js`); const ROUTE = await import(`${S}/routes/api/bmOnboard.js`); const posts = new Map(); ROUTE.registerBmOnboard(new Proxy({}, { get: (_t, m) => (p, ...h) => { if (m === 'post') posts.set(p, h.at(-1)); } }));
const post = (p, body) => new Promise((ok) => { const res = { status() { return this; }, set() { return this; }, json(j) { ok(j); return this; } }; posts.get(p)({ body, user: { username: 'own', role: 'admin' }, headers: {}, ip: '', params: {}, query: {} }, res, () => {}); });

/* ── 실제 회차(대상 → 사전 점검 → 새 값 → 실행 → 검증 → 저장 계정 갱신) — 가짜는 iDRAC HTTP 응답 하나 ── */
const devices = new Map();   // 주소 → 장비 비밀번호
let onPatch = null;   // 실행 도중(첫 장비가 새 값을 받는 순간) 한 번 부를 일 — 실행 전에 바뀐 서버에는 이제 보내지 않는다(74회차)
const J = (status, body) => ({ status, headers: { get: () => '' }, json: async () => body });
X._setChannelsForTest(() => ({ idrac: CI.createIdracChannel({ _fetch: async (url, o) => {
  const u = new URL(url); if (!devices.has(u.hostname)) throw new Error('connect ECONNREFUSED');
  if (u.pathname === '/redfish/v1/' && !o.headers.Authorization) return J(404, {});   // 어느 장비인지 묻는다(77회차) — 이 가짜는 태그를 말하지 않는다
  const [, pw] = Buffer.from(o.headers.Authorization.slice(6), 'base64').toString().split(':'); if (pw !== devices.get(u.hostname)) return J(401, {});
  if (o.method === 'PATCH') { const f = onPatch; onPatch = null; f?.(); devices.set(u.hostname, JSON.parse(o.body).Password); return J(200, {}); }
  if (/Accounts$/.test(u.pathname)) return J(200, { Members: [{ '@odata.id': `${u.pathname}/2` }] });
  if (/Accounts\/2$/.test(u.pathname)) return J(200, { '@odata.id': u.pathname, Id: '2', UserName: 'root', RoleId: 'Administrator', Enabled: true });
  return J(200, { AccountService: { '@odata.id': '/redfish/v1/AccountService' }, Accounts: { '@odata.id': '/redfish/v1/AccountService/Accounts' }, Members: [] });
} }) }));
async function realOp(name, ids, during) {
  const op = await O.createOp({ campaign: name, kind: 'idrac', method: 'random', candidates: ['OLD-1'], accounts: { device: 'root' }, pilotCount: ids.length, scope: { keys: ids.map((i) => `idrac:${i}`) } }, { by: 'alice' });
  let r = await R.startPrecheck(op.id); await r.done; await R.makePlan(op.id, {}, { by: 'alice' }); onPatch = during;
  r = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await r.done;
  const db = await pwDb(); const out = Object.fromEntries(db.all('SELECT key, state, detail FROM op_targets WHERE op_id = ?', op.id).map((t) => [t.key.slice(6), t]));
  await R.closeOp(op.id, {}); return out;
}

const { store } = await import(`${S}/store.js`); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcC', name: 'KR-CENTRAL' }, { id: 'vcF', name: 'KR-FAB' }] };   // 폴더의 법인은 지금 화면의 목록에서 찾는다
const mkKey = (name, o = {}) => { const r = KS.addKey({ name, privateKey: ed25519Key().pem, ...o }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.key.id; };

const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`); const D = await RUN.defaultOnboardDeps();
const look = async (rows, o) => (await RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${rows.map(line).join('\r\n')}\r\n`, 'utf8'), { ctx: ctxOf(o) })).rows;
const put = async (rows) => { const r = await look(rows); const a = RUN.applyOnboard(r, { D, by: 'x' }); assert.equal(a.ok, true, JSON.stringify(a)); return r; };

test('R72W-2 풀 수 없는 길을 시키지 않는다 — 막은 곳이 엣지로 옮기는 중인 서버면 되살리거나 반영을 기다리라고 말하고, 섞여 있으면 몇 대인지 말한다(키 회전 · 키 폴더 · 계정 삭제 · 계정 저장)', async () => {
  const [k1, k3] = [mkKey('w-old'), mkKey('w-dir')]; assert.equal(KS.updateKeyPlacement(k3, { folderCorp: 'vcF' }).ok, true); const lin = acct('w-lin', 'os', 'P'); const dev = acct('w-idr', 'idrac', 'P');
  const s1 = addB('w1', '10.81.1.1', { password: '', keyRef: k1 }); const s2 = addB('w2', '10.81.1.2', { password: '', credRef: lin }); addI('w3', 'https://10.81.1.3'); KS.noteAccountCopies(dev, ['w3']);
  const say = () => ({ rotate: REFS.rotateKey(k1, k3), folder: SSH.setKeyPlacement({ keyId: k1, folderCorp: 'vcF' }), del: REFS.deleteAccountIfUnused(lin), delI: REFS.deleteAccountIfUnused(dev), corp: REFS.accountUseIssue(KS.accountById(lin), { kind: 'os', corp: 'vcF', keyRef: '' }) });
  const wait = /엣지로 옮기는 중인 서버입니다\(등록 목록에 없음\) — 엣지가 반영했거나 중앙으로 되살린 뒤/; const firstFix = /먼저 바꾸|계정을 바꾼 뒤/;
  for (const [k, r] of Object.entries(say())) { assert.equal(r.ok, false, k); assert.doesNotMatch(r.reason, wait, k); if (k !== 'rotate' && k !== 'del') assert.match(r.reason, firstFix, `${k} ${r.reason}`); }
  move({ os: s1 }); move({ os: s2 }); move({ idrac: 'w3' }); for (const [k, r] of Object.entries(say())) { assert.equal(r.ok, false, k); assert.match(r.reason, /모두 엣지로 옮기는 중인/, k); assert.match(r.reason, wait, k); assert.doesNotMatch(r.reason, firstFix, k); }
  assert.deepEqual(say().folder.conflicts, [{ kind: 'server', name: 'w1', corp: 'vcC', moving: true }]);
  addB('w4', '10.81.1.4', { password: '', keyRef: k1 }); addB('w5', '10.81.1.5', { password: '', credRef: lin }); addI('w6', 'https://10.81.1.6'); KS.noteAccountCopies(dev, ['w6']); for (const [k, r] of Object.entries(say())) assert.match(r.reason, /이 가운데 1대는 엣지로 옮기는 중인/, k);
  for (const k of ['folder', 'delI', 'corp']) assert.match(say()[k].reason, firstFix, k);
  for (const n of ['w1', 'w2', 'w3']) back(n);
});

test('R72W-5 키 회전 — 보관을 고쳐 쓰지 못하면 멈추고 까닭을 돌려준다(옛 키를 퇴역하지 않는다) · 옮기는 중인 서버만 쓰는 키도 새 키의 기능 제한을 말한다', () => {
  const [k1, k2] = [mkKey('r-old'), mkKey('r-new')]; const s = addB('rk1', '10.82.1.1', { password: '', keyRef: k1 }); move({ os: s }); const keep = fs.readFileSync(HOLD_FILE);
  assert.equal(HOLD.heldEntries('os').length, 1); fs.rmSync(HOLD_FILE); fs.mkdirSync(path.join(HOLD_FILE, 'x'), { recursive: true });   // 읽어 둔 것은 메모리에 있고 쓰기만 실패한다
  const r = REFS.rotateKey(k1, k2); assert.deepEqual([r.ok, r.code, r.status], [false, 'write-failed', 500]); assert.match(r.reason, /보관을 고치지 못했습니다\(/); assert.equal(KS.keyById(k1).status, 'active'); assert.equal(HOLD.heldEntries('os')[0].keyRef, k1);
  fs.rmdirSync(path.join(HOLD_FILE, 'x')); fs.rmdirSync(HOLD_FILE); fs.writeFileSync(HOLD_FILE, keep); assert.equal(KS.updateKeyPlacement(k2, { features: ['conn-test'] }).ok, true);
  const ok = REFS.rotateKey(k1, k2); assert.deepEqual([ok.ok, ok.servers, ok.moving, ok.warnings?.map((w) => w.code)], [true, [], 1, ['key-feature']]); back('rk1'); assert.equal(osOf(s).keyRef, k2);
});

test('R72W-5 보관 고치기 — 그 쪽이 없는 항목(OS 만 있는 보관)은 건너뛴다 · 회차 닫기는 22 가 아닌 포트의 서버도 접속한 곳으로 본다', async () => {
  const s = addB('h1', '10.83.1.1'); move({ os: s }); let calls = 0; assert.deepEqual(HOLD.editHeld('idrac', (x) => { calls += 1; return { ...x, password: 'N' }; }), { ok: true, changed: 0 }); assert.equal(calls, 0);
  const dev = acct('h-idr', 'idrac', 'OLD-1'); addI('h2', 'https://10.83.1.2'); KS.noteAccountCopies(dev, ['h2']); assert.deepEqual(REFS.markBeforeIdracSave(KS.accountById(dev), { id: dev, password: 'NEW' }), { ok: true, changed: 1 }); back('h1');
  const lin = acct('h-lin', 'os', 'OLD-1'); const p = addB('h3', '10.83.1.3', { password: '', credRef: lin, port: 2222 }); const deps = { saveAccountChecked: async ({ input }) => KS.saveAccount(input, { by: 'a' }) };
  for (const [port, want] of [[22, { updated: 0, stale: 1, failed: 0 }], [2222, { updated: 1, stale: 0, failed: 0 }]]) { const op = await verifiedOp(`포트 ${port}`, 'os', [rowB(p, '10.83.1.3', port)], 'NEW-9'); assert.deepEqual((await C.syncSharedForOp(op, { _deps: deps })).accounts, want, `${port}`); await R.closeOp(op, {}); }
});

test('R72W-4 회차의 메모 — 저장하지 못한 서버를 회차가 센다 · 화면 말은 저장 자리의 이름으로 · 공통 계정으로 접속하는 서버는 세지 않는다 · 재검증은 다른 메모를 지우지 않는다', async () => {
  for (const [id, h] of [['m1', '10.84.1.1'], ['m2', '10.84.1.2'], ['m3', '10.84.1.3']]) { addI(id, `https://${h}`); devices.set(h, 'OLD-1'); }
  St.saveSettings({ ...St.loadSettings(), reverifyHours: 24 });
  const op = await O.createOp({ campaign: '메모', kind: 'idrac', method: 'random', candidates: ['OLD-1'], accounts: { device: 'root' }, pilotCount: 3, scope: { keys: ['idrac:m1', 'idrac:m2', 'idrac:m3'] } }, { by: 'alice' });
  let r = await R.startPrecheck(op.id); await r.done; const db = await pwDb(); const note = () => db.get('SELECT note FROM ops WHERE id = ?', op.id).note || ''; assert.equal(note().includes('저장하지 못한'), false); await R.makePlan(op.id, {}, { by: 'alice' });
  onPatch = () => IDR.updateServer('m1', { host: 'https://10.84.9.9' }); r = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await r.done; const of = (k) => { const t = db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op.id, `idrac:${k}`); return { state: t.state, detail: O.publicTarget(t).detail }; };   // 화면이 받는 메모(저장하지 못한 것은 unsaved 칸에서 만든다)
  assert.match(note(), /새 비밀번호를 포탈에 저장하지 못한 서버 1대\(‘사유’ 칸\)/); assert.deepEqual([of('m1').state, of('m2').detail], ['changed', '저장 계정 갱신(iDRAC 계정)']); assert.equal(/\(idrac\)|\(bmstor\)/.test(of('m1').detail), false);
  // 재검증: 통과를 앞에 적고 저장 메모는 남긴다 · 다시 하면 앞 재검증의 말만 바뀐다 · 회차 메모의 대수도 다시 센다
  IDR.updateServer('m1', { host: 'https://10.84.1.1' }); const re = async () => { const v = await R.startVerify(op.id, { re: true }); await v.done; }; await re(); await re();
  assert.match(of('m1').detail, /^재검증 통과 \d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z · 저장 계정 갱신 안 함\(iDRAC 계정 — /); assert.equal(of('m1').detail.split('재검증').length, 2); assert.equal(note().split('저장하지 못한 서버').length, 2);
  // 나머지 서버를 다시 점검해도 대수는 남는다 · 사람이 등록부를 원장의 값으로 고치면 다음 재검증에서 대수와 말이 함께 사라진다(73회차 R73W-4 — 예전 시험은 메모를 손으로 비워 '풀림' 을 흉내 내서, 실제로는 영영 남는 것을 못 잡았다)
  db.run("UPDATE op_targets SET state = 'pending' WHERE op_id = ? AND key = 'idrac:m3'", op.id); await (await R.startPrecheck(op.id, { all: true })).done; assert.match(note(), /저장하지 못한 서버 1대/, '점검 뒤');
  db.run("UPDATE op_targets SET state = 'changed' WHERE op_id = ? AND key = 'idrac:m3'", op.id); await re(); assert.match(note(), /저장하지 못한 서버 1대/);
  IDR.updateServer('m1', { password: (await Lg.currentValue('idrac:m1', 'root')).value }); await re(); assert.equal(note().includes('저장하지 못한'), false, note()); assert.match(of('m1').detail, /^재검증 통과 [^ ]+$/);
  devices.set('10.84.1.2', 'CHANGED-BY-HAND'); await re(); assert.match(of('m2').detail, /^재검증 거부 — 원장의 값이 맞지 않습니다\([^)]*\) · 저장 계정 갱신\(iDRAC 계정\)$/); assert.equal(of('m2').state, 'check'); await R.closeOp(op.id, {});
});

/* ── 온보딩 판정 · 적용 ── */
const CORPS = [{ id: 'vcC', name: 'KR' }, { id: 'vcE', name: 'EDGE' }]; const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,collect_via';
const ctxOf = (o = {}) => RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf: (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : null), rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...o }).ctx;
const ip = (h) => (h ? `https://${h}` : '');
/** [이름, 태그, iDRAC, OS, {법인 · 포트 · 수집 · iDRAC 계정}] → CSV 행 */
const line = ([n, tag, i, o, x = {}]) => `${n},${x.corp || 'KR'},${ip(i)},${i ? x.cred || 'c-idr' : ''},${tag},${o},${o ? x.port ?? '22' : ''},${o ? 'c-os' : ''},${x.via || 'central'}`;
const oss = (h) => BM.listBmServersRaw().filter((x) => x.host.startsWith(h)).map((x) => [x.name, x.host, x.id]); const says = (r, c) => r.warnings.find((w) => w.code === c)?.text || '';

test('R72W-5 온보딩 — iDRAC 칸만 적은 갱신에 거짓 "OS 등록이 남는다" 를 말하지 않는다 · 포트를 적은 두 행의 같은 주소는 표기가 달라도 겹친다', async () => {
  acct('c-idr', 'idrac', 'P1'); acct('c-os', 'os', 'O1'); await put([['v1', 'TV1', '10.85.1.1', '10.85.2.1']]);
  let [r] = await look([['v1', 'TV1', '10.85.1.9', '']]); assert.deepEqual([r.action, r.warnings.map((w) => w.code).filter((c) => c === 'pair-left')], ['update', []]);
  [r] = await look([['v1-new', 'TV1', '10.85.1.1', '']]); assert.ok(says(r, 'pair-left'), '이름을 바꾸며 OS 칸을 비우면 말한다');
  const two = await look([['v2', '', '', 'Srv-V.example'], ['v3', '', '', 'srv-v.example']]); assert.deepEqual(two.map((x) => x.code || x.action), ['new', 'dup-os']); assert.match(two[1].reason, /\(2행\)/);
});

// 등록부 파일을 못 읽게 만든다 — 이 파일의 마지막 시험으로 둔다
test('R72W-5 중앙의 iDRAC 등록부를 읽지 못하면 새 비밀번호를 저장하지 못했다고 남긴다(저장한 곳이 없는 것으로 보지 않는다)', async () => {
  fs.rmSync(path.join(tmp, 'idrac.json'), { force: true }); fs.mkdirSync(path.join(tmp, 'idrac.json')); const out = spawnSync(process.execPath, ['--input-type=module', '-e', `const { syncStored } = await import(${JSON.stringify(new URL('../src/pwrotate/credsync.js', import.meta.url).href)}); const r = await syncStored({ key: 'idrac:z', channel: 'idrac', host: 'https://10.86.1.1', port: 0 }, 'root', 'N'); console.log('RES' + JSON.stringify([r.updated, r.failed.map((x) => [x.where, x.code]), r.skipped]));`], { env: { ...process.env, CONFIG_DIR: tmp }, encoding: 'utf8' });
  assert.match(out.stdout, /RES\[\[\],\[\["idrac","registry-unreadable"\]\],\[\]\]/, out.stderr.slice(-600));
});

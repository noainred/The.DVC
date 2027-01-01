// 난수 비밀번호 정책 대응 — 회차가 공통 계정 서버를 나누는가의 판정(policy.splitOn 하나) · 시작 전 안내의 **라우트 → 화면** 계약 · 거절된 시작이 회차를 바꾸지 않는 것 · 승인(표지 · 막힘).
//   반증 secweb-1~4 의 회귀. 가짜 통로만 쓴다(서버 접속 없음) · 실제 라우트 핸들러 · 원장 · 등록부 · 공통 계정 저장소 · 감사 파일.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwsplitstart-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
// 승인은 요청한 사람이 지금도 자격(계정 · 관리자 · 설정 소유자 · 본인 OTP)이 있을 때만 듣는다 — 두 사람을 실제 계정으로 둔다
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) })); fs.writeFileSync(path.join(tmp, 'settings-owners.txt'), 'alice\nbob\n');
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const { splitOn } = await import('../src/pwrotate/policy.js'); const { approvalDigest } = await import('../src/pwrotate/approval.js'); const O = await import('../src/pwrotate/ops.js'); const R = await import('../src/pwrotate/runner.js'); const X = await import('../src/pwrotate/exec.js'); const St = await import('../src/pwrotate/settings.js'); const { pwDb } = await import('../src/pwrotate/db.js');
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const { sharedNotice, approvalNotice } = await import('../../web/src/views/tools/pwrotate/pwText.js');   // 화면이 실제로 쓰는 함수(순수)
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };

/* ── 가짜 통로 · 가짜 라우터(핸들러만 — 권한 · OTP 게이트는 pwrotateNext3118d 등이 본다) ── */
const SHARED = 'Shared#Common-1'; const box = new Map(); let how = () => 'ok';
const chan = () => ({
  async open(t, a, pw) { if (how(t) === 'mute' && box.get(t.host) !== SHARED) return { login: 'unreachable' }; if (box.get(t.host) !== pw) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: t.family, async probe(accts) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; }, async trySu() { return 'reject'; }, async trySuDropped() { return 'reject'; },
      async change(p) { box.set(t.host, p.newValue); return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(t, a, pw) { return how(t) === 'mute' ? 'unknown' : box.get(t.host) === pw ? 'ok' : 'reject'; } });
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() }));
const chains = new Map(); { const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
async function call(key, { id = '', body = {}, query = {}, user = 'alice' } = {}) {
  const [m, p] = key.split(' '); if (p.endsWith('/approve')) body = { digest: (await O.opView(id)).approval?.digest || '-', ...body };   // 화면이 하는 대로 — 보고 있는 요청의 표지를 함께 보낸다
  const res = { code: 200, body: null, set() { return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = JSON.parse(JSON.stringify(b)); return this; }, send(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, params: { id }, body, query, user: { username: user }, ip: '127.0.0.1' }, res); return res;
}
const audits = (id) => fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.target === id);
const quiet = async (fn) => { const c = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = c; } };

const base = { ...St.loadSettings(), waves: [100], reverifyHours: 0, batchSize: 5, concurrency: 1, twoPerson: false }; base.breaker = { ...base.breaker, consecutive: 20, sameReason: 50, minSample: 50 };
const setup = (patch = {}) => St.saveSettings({ ...base, ...patch }); setup();
const db = await pwDb(); let host = 0; let accSeq = 0;
const acct = (name) => { accSeq += 1; const r = KS.saveAccount({ name: name || `acc-${accSeq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, features: ['bm-usage', 'bm-storage'] }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (s) => addrKey(s.host, s.port, s.username);
/** 서버 한 대 — acc 가 있으면 공통 계정으로, 없으면 자기 비밀번호로 붙는다. */
function server(acc = null) { host += 1; const ip = `10.9.${Math.floor(host / 200)}.${(host % 200) + 1}`; const r = BM.saveBmServer({ name: `s${host}`, host: ip, port: 22, username: 'monitor', password: acc ? '' : SHARED, mounts: ['/'], enabled: true, vcenterId: 'vcA' }); assert.equal(r.ok, true, JSON.stringify(r)); box.set(ip, SHARED); if (acc) share(r.server.id, acc); return r.server.id; }
function share(id, acc) { const r = BM.setBmServerCredRef(id, acc.id, { expectAddr: addrOf(raw(id)) }); assert.equal(r.ok, true, JSON.stringify(r)); }
const row = (id) => { const s = raw(id); return { key: `bm:${id}`, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: s.name, hostName: s.name, ip: s.host, port: 22, vcenterId: 'vcA', corp: 'vcA', corpName: 'KR', exec: 'local', ad: 'unknown' }; };
async function ready(name, ids, { plan = null, ...over } = {}) {
  const op = await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false }, pilotCount: 5, ...over }, { by: 'alice', _targets: { rows: ids.map(row) } });
  await (await R.startPrecheck(op.id)).done; const p = await R.makePlan(op.id, plan || {}, { by: 'alice' }); assert.equal(p.ok, true, JSON.stringify(p)); return op.id;
}
const run = (fn) => quiet(async () => { const w = await fn(); await w.done; return w; });
const stateOf = (op, id) => db.get('SELECT state FROM op_targets WHERE op_id = ? AND key = ?', op, `bm:${id}`).state; const cfg = async (op) => (await O.opRow(op)).cfg; const approval = async (op) => (await O.opRow(op)).approvals;
const preview = async (op, query = {}) => (await call('get /pwrotate/ops/:id/wave-preview', { id: op, query })).body;
/** 공통 계정 저장소를 못 읽는 동안(권한 오류) — 어느 계정으로 붙는 서버인지 모른다. */
async function unreadable(fn) { const rd = fs.readFileSync; const op = fs.openSync; const bad = (f) => typeof f === 'string' && /bmonboard-keys|ssh-keys|onboard-keys|bmusage-keys/.test(path.basename(f)); const boom = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
  fs.readFileSync = (f, ...a) => (bad(f) ? boom() : rd(f, ...a)); fs.openSync = (f, ...a) => (bad(f) ? boom() : op(f, ...a)); KS._resetKeyStoreForTest();
  try { return await quiet(async () => { assert.ok(KS.keyStoreLoadError(), '저장소를 못 읽는 상태를 만들었다'); return fn(); }); } finally { fs.readFileSync = rd; fs.openSync = op; KS._resetKeyStoreForTest(); assert.equal(KS.keyStoreLoadError() || null, null); } }

test('계약 — 다음 단계 미리보기 라우트가 실제로 싣는 칸을 화면의 안내 함수가 그대로 읽는다(나눔 · 막음 · 물음 · 단일 · 저장 끔 · 없음)', async () => {
  const acc = acct('공용-모니터'); const KEYS = ['accounts', 'edgeN', 'edgeSame', 'heldN', 'heldText', 'hubSame', 'mode', 'n', 'names', 'refusedN', 'stopped', 'unsureN', 'waitN'];
  const split = await ready('계약 나눔', [server(acc), server()], { splitShared: true }); let sh = (await preview(split)).shared; assert.deepEqual(Object.keys(sh).sort(), KEYS); let v = sharedNotice(sh);
  assert.deepEqual([sh.mode, sh.n, sh.heldN], ['split', 1, 0]); assert.deepEqual([v.block, v.split], [false, false]); assert.match(v.text, /‘공용-모니터’.*서버 1대/);
  // 나눌 수 없는 서버만 있다 — 예전에는 라우트가 held 라는 이름으로 실어, 화면은 아무 말 없이 단추를 열어 두었다
  await unreadable(async () => { sh = (await preview(split)).shared; assert.deepEqual(Object.keys(sh).sort(), KEYS); assert.ok(sh.heldN > 0 && sh.heldText); v = sharedNotice(sh); assert.deepEqual([v.block, v.split, v.tone], [true, false, 'red']); assert.ok(v.text.includes(sh.heldText));
    const w = await call('post /pwrotate/ops/:id/wave', { id: split, body: {} }); assert.deepEqual([w.code, w.body.code], [409, 'PW_SHARED']); assert.ok(w.body.reason.includes(sh.heldText)); });
  const ask = await ready('계약 물음', [server(acc)], { splitShared: false }); v = sharedNotice((await preview(ask)).shared); assert.deepEqual([v.block, v.split], [true, true]);
  const single = await ready('계약 단일', [server(acc)], { method: 'single', singleScope: 'all', plan: { single: { values: { '*': 'Zx9#Single-Value-2026a' } } } }); v = sharedNotice((await preview(single)).shared); assert.deepEqual([v.block, v.split], [false, false]); assert.match(v.text, /단일 비밀번호/);
  const none = await ready('계약 없음', [server()], { splitShared: true }); sh = (await preview(none)).shared; assert.deepEqual([sh.n, sh.heldN], [0, 0]); assert.equal(sharedNotice(sh), null);
  setup({ credSync: false }); try { const off = await ready('계약 끔', [server(acc)], { splitShared: true }); sh = (await preview(off)).shared; assert.equal(sh.mode, 'nosync', '켜 두어도 저장하지 않는 회차는 나누지 않는다'); v = sharedNotice(sh); assert.equal(v.block, false); assert.match(v.text, /저장하지 않습니다/);
    // 못 읽는 서버뿐이면(n = 0) 나누지 않는 회차는 말하지 않는다 — 예전 문구는 ‘서버 0대가 있습니다’ 였다
    await unreadable(async () => { const s2 = (await preview(off)).shared; assert.deepEqual([s2.n, s2.heldN > 0], [0, true]); assert.equal(sharedNotice(s2), null); assert.equal(approvalNotice(s2), null); }); } finally { setup(); }
});

test('시작 상자가 말하는 공통 계정의 대수는 지금 보낼 서버만이다 · 나누지 않는 회차의 미리보기도, 나누면 받지 못하는 판의 엣지를 미리 말한다(‘나누고 시작’ 을 누른 뒤에야 알지 않게)', async () => {
  const { REASONS } = await import('../src/pwrotate/classify.js'); const E = await import('../src/pwrotate/edgeOps.js'); const stuckOf = (x) => (x.stuck ? [x.stuck.n, x.stuck.text] : null); const back = () => R._setExecNowForTest();
  try {
    const acc = acct(); const [a, b] = [server(acc), server(acc)]; const op = await ready('보낼 서버만', [a, b], { splitShared: true }); let x = await preview(op); assert.deepEqual([x.count, x.shared.n, stuckOf(x)], [2, 2, null]);
    R._setExecNowForTest(async () => (t) => (t.key === `bm:${b}` ? { reason: 'exec-moved' } : null)); x = await preview(op); assert.deepEqual([x.count, x.shared.n, x.shared.accounts, stuckOf(x)], [2, 1, 1, [1, REASONS['exec-moved']]]);
    // 나누지 않는 회차에, 공통 계정으로 붙는 이 포탈의 서버 한 대와 판이 낮은 엣지의 서버 한 대
    const [c, d] = [server(acct()), server()]; const ask = await ready('물음', [c, d], { splitShared: false }); db.run("UPDATE op_targets SET exec = 'edge:e-old' WHERE op_id = ? AND key = ?", ask, `bm:${d}`); R._setExecNowForTest(async () => () => null); const poll = (split) => E.takeEdgeJobs('e-old', { startAck: true, tls: true, enc: true, demo: null, split });
    poll(true); x = await preview(ask); assert.deepEqual([x.shared.mode, x.shared.n, stuckOf(x)], ['ask', 1, null], '나눌 줄 아는 엣지'); poll(false); x = await preview(ask); assert.deepEqual([x.count, x.none, stuckOf(x)], [2, false, [1, REASONS['edge-old']]]); assert.deepEqual([sharedNotice(x.shared).block, sharedNotice(x.shared).split], [true, true], '단추는 그대로 ‘나누고 시작’ 이다');
    const w = await run(() => R.startWave(ask, { by: 'alice', splitShared: true })); assert.deepEqual([w.started, w.stuck, stateOf(ask, c), stateOf(ask, d)], [1, 1, 'changed', 'pending']);
    // 공통 계정을 쓰는 서버가 없으면 나눌 일도 없다 — 판이 낮은 엣지에도 보낸다
    const [e, f] = [server(), server()]; const none = await ready('나눌 것 없음', [e, f], { splitShared: false }); db.run("UPDATE op_targets SET exec = 'edge:e-old' WHERE op_id = ? AND key = ?", none, `bm:${f}`); assert.equal(stuckOf(await preview(none)), null);
  } finally { back(); E._resetForTest(); }
});

test('판정은 하나 — 켜 두어도 저장을 끈 회차 · 단일 · 공통 계정 서버가 없는 종류는 나누지 않는다: 화면 칸(splits) · 만들기 응답 · 감사가 같은 말을 한다', async () => {
  const c = (over = {}, kind = 'os') => ({ kind, cfg: { splitShared: true, method: 'random', settings: { credSync: true }, ...over } });
  for (const [op, want] of [[c(), true], [{ cfg: c().cfg }, true], [c({ settings: {} }), true], [c({ settings: { credSync: false } }), false], [c({ method: 'single' }), false], [c({ splitShared: false }), false], [c({ splitShared: undefined }), false], [c({}, 'idrac'), false], [c({}, 'esxi'), false], [null, false]]) assert.equal(splitOn(op), want, JSON.stringify(op));
  const acc = acct(); const make = async (name) => { const id = server(acc); const r = await call('post /pwrotate/ops', { body: { campaign: name, kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], root: false }, scope: { keys: [`bm:${id}`] }, splitShared: true } }); assert.equal(r.code, 200, JSON.stringify(r.body)); return r.body; };
  const on = await make('감사 켬'); assert.equal(on.splits, true); assert.equal((await O.opView(on.id)).splits, true); assert.match(audits(on.id)[0].detail, /공통 계정 서버는 바꾸기 직전에 자기 비밀번호로 나눔/);
  setup({ credSync: false }); let off; try { off = await make('감사 끔'); } finally { setup(); }
  assert.equal(off.splits, false); const v = await O.opView(off.id); assert.deepEqual([v.splits, v.cfg.splitShared], [false, true], '켜 둔 것과 나누는 것은 다르다'); assert.doesNotMatch(audits(off.id)[0].detail, /나눔/);
  // 소스 — 켜 둔 값(cfg.splitShared)을 판정으로 읽는 곳이 되살아나지 않게
  assert.doesNotMatch(stripComments(fs.readFileSync(path.join(SRC, 'routes/admin/pwrotate.js'), 'utf8')), /b\.splitShared ===|f\.splitShared \?/);
});

test('거절된 시작은 회차를 바꾸지 않는다 — 나눌 수 없음 · 앞 단계 확인 필요로 막힌 ‘나누고 시작’ 뒤에도 다음 미리보기는 다시 묻는다 · 받아들인 시작만 설정을 남긴다', async () => {
  const acc = acct(); const a = server(acc); const op = await ready('거절', [a], { splitShared: false });
  await unreadable(async () => { const w = await call('post /pwrotate/ops/:id/wave', { id: op, body: { splitShared: true } }); assert.deepEqual([w.code, w.body.code], [409, 'PW_SHARED']); }); assert.equal((await cfg(op)).splitShared, false); assert.equal((await preview(op)).shared.mode, 'ask');
  const plain = await call('post /pwrotate/ops/:id/wave', { id: op, body: {} }); assert.equal(plain.code, 409, '나누기를 말하지 않은 시작은 여전히 막힌다'); assert.equal(box.get(raw(a).host), SHARED);
  // 시험 단계의 한 대가 확인 필요 — 화면의 첫 ‘나누고 시작’ 은 늘 확인 표시 없이 나간다
  const own = Array.from({ length: 5 }, () => server()); const last = server(acc); const op2 = await ready('확인 필요', [...own, last], { splitShared: false });
  how = (t) => (t.host === raw(own[0]).host ? 'mute' : 'ok'); await run(() => R.startWave(op2, { by: 'alice' })); how = () => 'ok'; box.set(raw(own[0]).host, 'Human#Changed-2'); await run(() => R.startVerify(op2)); assert.equal(stateOf(op2, own[0]), 'check');
  let w = await call('post /pwrotate/ops/:id/wave', { id: op2, body: { splitShared: true } }); assert.deepEqual([w.code, w.body.needAck], [409, true]); assert.equal((await cfg(op2)).splitShared, false, '확인을 물으며 막힌 시작도 마찬가지'); assert.equal(sharedNotice((await preview(op2)).shared).split, true, '두 번째 누름도 나누기를 함께 보낸다');
  // 판정하는 사이에 다른 쓰기가 cfg 를 고쳐도(재검증 예약) 저장된 것 위에 나누기 칸만 얹는다 — 판정을 시작할 때 읽은 사본으로 덮지 않는다
  const all = db.all; let hit = 0; const c0 = await cfg(op2); db.all = function (sql, ...a) { if (!hit && /op_targets/.test(sql)) { hit = 1; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify({ ...c0, reverifyAt: 1234 }), op2); } return all.call(this, sql, ...a); };
  try { w = await run(() => R.startWave(op2, { by: 'alice', splitShared: true, ackAttention: true })); } finally { db.all = all; } assert.equal(hit, 1); assert.deepEqual([w.split, w.turnedOn], [1, true]); assert.equal((await cfg(op2)).splitShared, true); assert.equal((await cfg(op2)).reverifyAt, 1234, '앞 실행이 적은 재검증 예약을 지우지 않는다'); assert.equal(stateOf(op2, last), 'changed');
});

test('승인 — 나누기를 켠 요청은 요청과 함께 저장되고 승인자가 본다(대수 · 범위 · 안내) · 표지는 나누기에도 묶인다', async () => {
  setup({ twoPerson: true }); try {
    const acc = acct('법인-공통'); const ids = [server(acc), server(acc), server()]; const op = await ready('승인 나눔', ids, { splitShared: false });
    const w = await call('post /pwrotate/ops/:id/wave', { id: op, body: { splitShared: true, corps: ['vcA'] } }); assert.deepEqual([w.code, w.body.needApproval, w.body.count], [200, true, 3]); assert.equal((await cfg(op)).splitShared, true); assert.match(audits(op).at(-1).detail, /공통 계정 나누기 켬 · 공통 계정 서버 2대는 바꾸기 직전에 자기 비밀번호로 나눔/);
    const v = await O.opView(op); assert.equal(v.splits, true); assert.deepEqual([v.approval.count, v.approval.corps, v.approval.requestedBy], [3, ['vcA'], 'alice']); assert.equal(v.approval.digest, (await approval(op)).digest, '표지를 함께 싣는다 — 승인은 화면에서 본 그 요청에만 듣는다'); assert.equal((await call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob', body: { digest: undefined } })).code, 400, '표지 없는 승인은 받지 않는다'); assert.equal((await call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob', body: { digest: 'f'.repeat(32) } })).body.code, 'approval-changed');
    const n = approvalNotice((await preview(op, { corps: v.approval.corps.join(',') })).shared); assert.equal(n.block, false); assert.match(n.text, /‘법인-공통’.*서버 2대/);
    // 표지 — 요청 뒤 나누기만 달라져도 그 요청으로는 시작하지 않는다
    const o = await O.opRow(op); const keys = ids.map((id) => `bm:${id}`); const off = { ...o, cfg: { ...o.cfg, splitShared: false } }; assert.notEqual(approvalDigest(o, 0, keys), approvalDigest(off, 0, keys)); assert.equal(approvalDigest(off, 0, keys), approvalDigest({ ...o, cfg: { ...o.cfg, settings: { ...o.cfg.settings, credSync: false } } }, 0, keys), '실제로 나누는가에 묶는다(켜 두었는가가 아니라)');
    await O.setOp(op, { cfg: { ...o.cfg, splitShared: false } }); let r = await call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob' }); assert.equal(r.code, 409); assert.match(r.body.reason, /요청 뒤 대상이 달라졌습니다/); assert.equal(await approval(op), null);
    await O.setOp(op, { cfg: { ...o.cfg, splitShared: false } }); await call('post /pwrotate/ops/:id/wave', { id: op, body: { splitShared: true } }); r = await quiet(() => call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob' })); assert.equal(r.code, 200, JSON.stringify(r.body)); assert.match(audits(op).at(-1).detail, /공통 계정 서버 2대는 바꾸기 직전에 자기 비밀번호로 나눔/);
    for (let i = 0; i < 400 && R.isRunning(op); i++) await new Promise((z) => setTimeout(z, 10)); for (const id of ids) assert.equal(stateOf(op, id), 'changed');
  } finally { setup(); }
});

test('요청 뒤 공통 계정 서버가 생기면 — 승인은 막히고 요청을 지운다(승인자는 나누기를 켤 수 없다) · 그 뒤 ‘나누고’ 다시 요청하면 나아간다 · 못 읽어 막혀도 지우고 까닭을 말한다 · 다른 까닭의 실패는 요청을 남긴다', async () => {
  setup({ twoPerson: true }); try {
    const acc = acct(); const a = server(); const b = server(); const op = await ready('늦게 생김', [a, b], { splitShared: false }); assert.equal((await call('post /pwrotate/ops/:id/wave', { id: op, body: {} })).body.needApproval, true); share(b, acc);
    const n = approvalNotice((await preview(op)).shared); assert.equal(n.block, true); assert.match(n.text, /요청 취소/); assert.doesNotMatch(n.text, /단추를 누르면 이 회차는/, '승인자가 누를 수 없는 단추를 말하지 않는다');
    let r = await call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob' }); assert.deepEqual([r.code, r.body.code, r.body.reason], [409, 'PW_SHARED', '요청 뒤 공통 계정으로 접속하는 서버가 생겼습니다 — 나누고 다시 요청하세요']); assert.equal(await approval(op), null); assert.equal((await O.opView(op)).approval, null); assert.equal((await cfg(op)).splitShared, false, '승인자 모르게 켜지지 않는다'); assert.equal(stateOf(op, b), 'pending');
    // 승인 대기 중 다른 사람이 ‘나누고’ 를 보내도 앞 사람의 요청에 얹히지 않는다 — 새 요청이 되고 그 사람은 승인할 수 없다
    await call('post /pwrotate/ops/:id/wave', { id: op, user: 'bob', body: { splitShared: true } }); assert.equal((await approval(op)).requestedBy, 'bob'); r = await call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob' }); assert.equal(r.code, 403); assert.equal((await approval(op)).requestedBy, 'bob');
    // 못 읽는 동안의 승인 — 까닭을 말하고 요청을 지운다
    await unreadable(async () => { r = await call('post /pwrotate/ops/:id/approve', { id: op, user: 'alice' }); }); assert.deepEqual([r.code, r.body.code], [409, 'PW_SHARED']); assert.match(r.body.reason, /나눌 수 없어 시작하지 않았습니다.*승인 요청은 지웠습니다/); assert.doesNotMatch(r.body.reason, /서버가 생겼습니다/); assert.equal(await approval(op), null);
    // 다른 까닭(앞 단계가 끝나지 않음)으로 막힌 승인은 예전 그대로 요청을 남긴다
    assert.equal((await call('post /pwrotate/ops/:id/wave', { id: op, body: {} })).body.needApproval, true); const ap = await approval(op); db.run("UPDATE op_targets SET state = 'running', wave = 0 WHERE op_id = ? AND key = ?", op, `bm:${a}`); await O.setOp(op, { wave: 0, approvals: { ...ap, wave: (await R.previewWave(op)).wave, digest: approvalDigest(await O.opRow(op), (await R.previewWave(op)).wave, [`bm:${b}`]) } });
    r = await call('post /pwrotate/ops/:id/approve', { id: op, user: 'bob' }); assert.equal(r.code, 409); assert.match(r.body.reason, /앞 단계가 아직 끝나지 않았습니다/); assert.equal((await approval(op)).requestedBy, 'alice'); assert.equal((await approval(op)).approvedBy, undefined);
  } finally { setup(); }
});

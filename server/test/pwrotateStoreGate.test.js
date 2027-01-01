// 일괄 비밀번호 변경 × 키볼트 — 바꾼 비밀번호를 포탈의 저장 계정에 적을 수 없는 서버는 **바꾸기 전에** 멈춘다(재반증 S7: 장비만 바뀌고 포탈은 옛 값으로 남았다).
//   가짜 통로만 쓴다(서버 접속 없음). 사전 판정의 표는 keyvaultJudge.test.js S7.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwgate-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const O = await import('../src/pwrotate/ops.js'); const R = await import('../src/pwrotate/runner.js'); const X = await import('../src/pwrotate/exec.js'); const E = await import('../src/pwrotate/edgeOps.js'); const St = await import('../src/pwrotate/settings.js');
const { pwDb } = await import('../src/pwrotate/db.js'); const BM = await import('../src/bmstor/registry.js'); const KDB = await import('../src/keyvault/db.js');
const DB = path.join(tmp, 'keyvault.db'); const OLD = 'Old#Root1-root'; const NEW = 'Zx9#Single-Value-2026a';

const box = new Map(); let onChange = null;   // 대상 key → 지금 비밀번호
const chan = () => ({
  async open(t, a, pw) { return box.get(t.key) !== pw ? { login: 'reject' } : { login: 'ok', session: { persistent: true, family: 'linux',
    async probe(accts) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; }, async trySu() { return 'reject'; }, async trySuDropped() { return 'reject'; },
    async change(p) { box.set(t.key, p.newValue); onChange?.(t.key); return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(t, a, pw) { return box.get(t.key) === pw ? 'ok' : 'unknown'; } });
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan() })); E._resetForTest();
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 1, concurrency: 1 });
const db = await pwDb(); const stateOf = (op, key) => db.get('SELECT state FROM op_targets WHERE op_id = ? AND key = ?', op.id, key).state;
const add = (n, over = {}) => { const r = BM.saveBmServer({ name: `s${n}`, host: `10.6.0.${n}`, port: 22, username: 'root', password: OLD, mounts: ['/'], enabled: true, ...over }); assert.equal(r.ok, true, JSON.stringify(r)); const key = `bm:${r.server.id}`; box.set(key, OLD);
  return { key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: `s${n}`, hostName: `s${n}`, ip: `10.6.0.${n}`, host: `10.6.0.${n}`, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown' }; };
async function ready(name, rows, accounts = ['root'], more = {}) {
  const op = await O.createOp({ campaign: name, kind: 'os', method: 'single', singleScope: 'all', candidates: [OLD], accounts: { linuxLogin: accounts, ...more }, pilotCount: 5 }, { by: 'alice', _targets: { rows } });
  const p = await R.startPrecheck(op.id); await p.done; const plan = await R.makePlan(op.id, { single: { values: { '*': NEW } } }, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan.failures || plan.errors || '')); return op;
}
const good = () => { const g = fs.readFileSync(DB); return () => { KDB._resetVaultDbForTest(); for (const x of ['', '-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, g); }; };
const breakStore = () => { KDB.dropVaultDb(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.rmSync(DB); fs.writeFileSync(DB, 'garbage'.repeat(3000)); };
const quiet = async (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; } };
const pwOf = (key) => BM.listBmServersRaw().find((s) => `bm:${s.id}` === key).password;

test('시작하기 전에 저장소를 못 쓰면 — 409 로 시작하지 않는다(장비 그대로 · 대기) · 저장 계정 갱신을 끈 회차는 묻지 않는다', async () => {
  const t = add(1); const t2 = add(4); const op = await ready('시작 전', [t]); BM.listBmServersRaw(); const back = good(); breakStore();
  try { await quiet(() => assert.rejects(R.startWave(op.id, { by: 'alice', ackAttention: true }), (e) => e.status === 409 && e.code === 'PW_STORE' && /1대.*저장할 수 없어 바꾸지 않았습니다.*키볼트 저장소/.test(e.message) && !e.message.includes(NEW)));
  assert.equal(box.get(t.key), OLD); assert.equal(stateOf(op, t.key), 'pending');
  St.saveSettings({ ...St.loadSettings(), credSync: false }); try { await quiet(async () => { const op2 = await ready('갱신 끔', [t2]); const w = await R.startWave(op2.id, { by: 'alice', ackAttention: true }); await w.done; }); assert.equal(box.get(t2.key), NEW); } finally { St.saveSettings({ ...St.loadSettings(), credSync: true }); }
  } finally { back(); box.set(t.key, OLD); }
});

test('도는 중에 저장소가 망가지면 — 다음 묶음을 보내기 전에 멈추고 사유를 적는다 · 먼저 바뀐 서버의 새 값은 포탈에 저장돼 있다', async () => {
  const a = add(2); const b = add(3); const op = await ready('도는 중', [a, b]); BM.listBmServersRaw(); const seen = []; let back = null; onChange = (key) => seen.push(key);
  // 첫 서버의 새 값이 저장된 바로 뒤(등록부 파일 쓰기 → 커밋이 끝난 다음 틱) · 다음 묶음을 보내기 전에 저장소를 망가뜨린다
  const REG = path.join(tmp, 'bm-storage.json'); const mv = fs.renameSync; fs.renameSync = (x, y) => { mv(x, y); if (y === REG && !back) queueMicrotask(() => { back = good(); breakStore(); }); };
  try { await quiet(async () => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; }); } finally { fs.renameSync = mv; onChange = null; }
  assert.equal(seen.length, 1, '한 대만 바뀌었다'); const [first] = seen; const other = first === a.key ? b.key : a.key; assert.equal(box.get(other), OLD); assert.equal(pwOf(first), NEW);
  const o = await O.opRow(op.id); assert.match(o.note, /저장할 수 없어 멈췄습니다: 키볼트 저장소.*아직 바꾸지 않은 서버 1대는 대기로 남습니다\.$/, '모두 저장된 회차에는 ‘저장하지 못한 서버’ 를 말하지 않는다'); assert.equal(stateOf(op, other), 'pending'); back();
});

/* ── 여섯 번째 반증 — 재현된 것 ─────────────────────────────────────── */
const REG = path.join(tmp, 'bm-storage.json'); const run = async (op) => quiet(async () => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; return O.opRow(op.id); });
const U = await import('../src/pwrotate/unsaved.js'); const detail = async (op, key) => { U.forgetView(op.id); return (await O.listOpTargets(op.id)).find((t) => t.key === key).detail || ''; }; const unsaved = async (op) => { U.forgetView(op.id); return (await O.opView(op.id)).unsaved; };   // 화면이 보는 메모 · 수
/** 등록부 파일만 못 쓰는 상태(ENOSPC 흉내) — 시작 전 확인은 통과하고 저장만 실패한다. */
const regFull = () => { const mv = fs.renameSync; fs.renameSync = (x, y) => { if (y === REG) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); return mv(x, y); }; return () => { fs.renameSync = mv; }; };

test('R1 · R3 · R9 바꾼 비밀번호를 등록부에 저장하지 못하면 — 다음 묶음을 바꾸지 않는다 · 메모가 두 수를 말한다 · 재검증이 다시 저장하고, 저장하기 전에는 실패 메모를 지우지 않는다', async () => {
  const ts = [10, 11, 12, 13].map((n) => add(n)); const op = await ready('등록부만 가득', ts); let ok = regFull();
  try { const o = await run(op); const hit = ts.filter((t) => box.get(t.key) === NEW); assert.equal(hit.length, 1, '한 대만 바뀌었다'); const [a] = hit;
    assert.match((await unsaved(op)).text, /^바뀐 비밀번호를 포탈에 저장하지 못한 서버 1대 — .*재검증/); assert.match(o.note, /^포탈에 저장할 수 없어 멈췄습니다: 바꾼 비밀번호를 저장하지 못한 서버가 생겼습니다\. 아직 바꾸지 않은 서버 3대는 대기로 남습니다\./); assert.equal(o.note.includes(NEW), false);
    assert.equal(pwOf(a.key), OLD); assert.match(await detail(op, a.key), /^저장 계정 갱신 실패\(bmstor\)/);
    await quiet(async () => { const v = await R.startVerify(op.id, { re: true }); await v.done; }); assert.match(await detail(op, a.key), /^저장 계정 갱신 실패\(bmstor\) · 재검증 통과/, '아직 저장하지 못했다'); assert.match((await unsaved(op)).text, /저장하지 못한 서버 1대/); assert.equal(pwOf(a.key), OLD);
    const was = await O.opRow(op.id); await O.setOp(op.id, { status: 'idle', note: '' });   // 멈춘 회차가 이어받는 앞 메모가 아니라 이번 실행이 적는 것을 본다
    const off = { async open() { return { login: 'unreachable' }; }, async validate() { return 'unknown'; } }; X._setChannelsForTest(() => ({ ssh: off, guest: off })); try { await quiet(async () => { const v = await R.startVerify(op.id, { re: true }); await v.done; }); } finally { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan() })); }
    assert.match(await detail(op, a.key), /저장 계정 갱신 실패\(bmstor\)/); assert.match((await unsaved(op)).text, /저장하지 못한 서버 1대/, '붙지 못해 다시 저장해 보지 못한 것도 남은 것으로 센다');
    await O.setOp(op.id, { status: was.status, note: was.note });
    ok(); ok = () => {}; const v = await R.startVerify(op.id, { re: true }); await v.done; assert.equal(pwOf(a.key), NEW, '재검증이 원장의 값을 다시 저장한다'); assert.doesNotMatch(await detail(op, a.key), /갱신 실패/); assert.match(await detail(op, a.key), /^저장 계정 갱신\(bmstor\) · 재검증 통과/);
    const before = fs.statSync(REG).ino; const v2 = await R.startVerify(op.id, { re: true }); await v2.done; assert.equal(fs.statSync(REG).ino, before, '이미 같은 값이면 등록부를 다시 쓰지 않는다'); assert.match(await detail(op, a.key), /^재검증 통과/);
    const next = await run(op); assert.equal(next.note || '', ''); for (const t of ts) { assert.equal(box.get(t.key), NEW); assert.equal(pwOf(t.key), NEW); }
  } finally { ok(); }
});

test('R1 디스크 여유가 등록부보다 작으면 — 권한은 멀쩡해도 시작 전에 409 · 확인하느라 쓴 임시 파일이 남지 않는다', async () => {
  const t = add(14); const op = await ready('여유 없음', [t]); const w = fs.writeSync; const size = fs.statSync(REG).size;
  fs.writeSync = (fd, b, ...r) => { if (Buffer.isBuffer(b) && b.length >= size) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return w(fd, b, ...r); };
  try { await quiet(() => assert.rejects(R.startWave(op.id, { by: 'alice', ackAttention: true }), (e) => e.status === 409 && e.code === 'PW_STORE' && /bm-storage\.json.*ENOSPC/.test(e.message))); } finally { fs.writeSync = w; }
  assert.equal(box.get(t.key), OLD); assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.includes('.tmp-')), []);
});

test('R7 · R8 저장할 것이 있는 서버만 센다 — 바꾸는 계정과 저장된 계정이 다르면 막지 않는다 · 키만 있는 공통 계정 + 비밀번호 고정은 자기 비밀번호라 세고 갱신한다', async () => {
  const C = await import('../src/pwrotate/credsync.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const crypto = await import('node:crypto');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const k = KS.addKey({ name: 'k1', privateKey }, { by: 'a' }); const acc = KS.saveAccount({ name: 'kr-key', kind: 'os', corp: 'vc1', username: 'ops', keyRef: k.key.id }, { by: 'a' }); assert.equal(acc.ok, true, JSON.stringify(acc));
  const other = add(16, { username: 'svcmon' }); const pinned = add(17, { credRef: acc.account.id, osAuth: 'password', vcenterId: 'vc1', bindApproved: true });
  const op = await ready('다른 계정', [other]); const back = good(); breakStore();
  try {
    await quiet(async () => { assert.equal(await C.storeRefusal([other], { accountsOf: () => ['root'] }), null); assert.equal((await C.storeRefusal([other], { accountsOf: () => ['svcmon'] })).n, 1);
      assert.equal((await C.storeRefusal([pinned], { accountsOf: () => ['ops'] })).n, 1, '이름은 공통 계정의 로그인 이름'); assert.equal(await C.storeRefusal([pinned], { accountsOf: () => ['root'] }), null); });
    await run(op); assert.equal(box.get(other.key), NEW, '저장할 것이 없는 서버는 막지 않는다'); assert.equal(stateOf(op, other.key), 'changed');
  } finally { back(); }
  assert.deepEqual((await C.syncStored(pinned, 'ops', NEW)).updated, ['bmstor']); assert.equal(pwOf(pinned.key), NEW);
});

test('R3 변경을 보낸 뒤 결과를 모르던 서버 — 검증이 확정해도 저장하지 못했으면 그렇다고 말하고, 닫을 때도 센다', async () => {
  const t = add(18); const op = await ready('결과 모름', [t]); const back = good();
  const c = chan(); let gone = false; const cut = { async open(...a) { if (gone) return { login: 'unreachable' }; const r = await c.open(...a); if (r.session) r.session.change = async (p) => { box.set(t.key, p.newValue); gone = true; throw new Error('끊김'); }; return r; }, async validate() { return 'unknown'; } };   // 바뀐 직후 끊김
  X._setChannelsForTest(() => ({ ssh: cut, guest: cut })); try { await run(op); } finally { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan() })); }
  assert.notEqual(stateOf(op, t.key), 'changed', '전제'); breakStore();
  try { await quiet(async () => { const v = await R.startVerify(op.id); await v.done; }); assert.equal(stateOf(op, t.key), 'changed'); assert.match(await detail(op, t.key), /^저장 계정 갱신 실패\(bmstor\)/); assert.match((await unsaved(op)).text, /저장하지 못한 서버 1대/);
    const c1 = await quiet(() => R.closeOp(op.id)); assert.equal(c1.unsavedLeft, 1);
  } finally { back(); }
});

test('물려받은 공통 계정으로 붙는 서버의 새 값은 그 공통 계정 하나에만 적는다 — 서버마다 root 전용 비밀번호를 만들고 승인을 지워 그 계정을 쓰던 서버 전부가 접속을 잃었다(재현)', async () => {
  const C = await import('../src/pwrotate/credsync.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const STA = await import('../src/sshaccess/state.js'); const REFS = await import('../src/bmusage/onboard/refs.js');
  const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
  const acc = KS.saveAccount({ name: 'grp', kind: 'os', corp: 'vc1', username: 'mon', password: OLD }, { by: 'a' }); assert.equal(acc.ok, true, JSON.stringify(acc));
  const as = STA.setAssign('vc1', 'linux', { account: acc.account.id, auth: '' }, { by: 'a' }); assert.equal(as.ok, true, JSON.stringify(as));
  const rows = [21, 22].map((n) => add(n, { password: '', vcenterId: 'vc1', os: 'linux' })); const raw = (t) => BM.listBmServersRaw().find((s) => `bm:${s.id}` === t.key); const at = (t) => { const a = REFS.resolveOsAuth(raw(t), { feature: 'bm-usage' }); return a.ok ? `${a.username}/${a.password}` : a.code; };
  const ap = BM.setBmServersInherit(rows.map((t) => { const s = raw(t); return { id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: BM.inheritKeyOf(s) }; }), { by: 'a' }); assert.equal(ap.done.length, 2, JSON.stringify(ap));
  assert.deepEqual(rows.map(at), [`mon/${OLD}`, `mon/${OLD}`]);
  // 저장소를 못 써도 막지 않는다 — 이 서버들만의 저장 비밀번호가 없다
  const back = good(); breakStore(); try { await quiet(async () => assert.equal(await C.storeRefusal(rows, { accountsOf: () => ['mon'] }), null)); } finally { back(); }
  const op = await ready('물려받음', rows, ['mon'], { root: false, loginSelf: true }); await run(op);
  assert.deepEqual(rows.map((t) => [box.get(t.key), stateOf(op, t.key)]), [[NEW, 'changed'], [NEW, 'changed']]);
  assert.deepEqual(rows.map((t) => [raw(t).password || '', !!raw(t).inherit]), [['', true], ['', true]], '전용 비밀번호를 만들지 않고 승인을 둔다');
  const saved = [];   // 공통 계정은 한 대에 로그인해 본 뒤 저장한다 — 여기서는 그 로그인만 건너뛴다(실제 SSH 로 받은 로그인을 세는 확인은 재현 도구가 했다)
  const saveAccountChecked = async ({ input, verifyServerId, by }) => { saved.push([input.id, input.password, rows.some((t) => t.key === `bm:${verifyServerId}`)]); return KS.saveAccount(input, { by }); };
  const s = await C.syncSharedForOp(op.id, { by: 'a', _deps: { saveAccountChecked } }); assert.equal(s.accounts.updated, 1, JSON.stringify(s)); assert.deepEqual(saved, [[acc.account.id, NEW, true]]); assert.deepEqual(rows.map(at), [`mon/${NEW}`, `mon/${NEW}`]);
});

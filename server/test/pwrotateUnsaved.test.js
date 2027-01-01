// 일괄 비밀번호 변경 × 저장 계정 — ‘장비는 바뀌었는데 포탈(법인 엣지)에는 아직 적지 못한 서버’ 를 원장과 포탈의 지금 값을 견줘 가린다(pwrotate/unsaved.js · 일곱 · 여덟 번째 반증 19건 — 모두 재현된 것).
//   가짜 통로만 쓴다(주소마다 비밀번호 · 서버 접속 없음). 이름 앞 번호 — U = 일곱 번째 · V = 여덟 번째 반증의 지적.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwunsaved-')); process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; test.after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const O = await import('../src/pwrotate/ops.js'); const R = await import('../src/pwrotate/runner.js'); const X = await import('../src/pwrotate/exec.js'); const E = await import('../src/pwrotate/edgeOps.js'); const St = await import('../src/pwrotate/settings.js'); const U = await import('../src/pwrotate/unsaved.js');
const { pwDb } = await import('../src/pwrotate/db.js'); const BM = await import('../src/bmstor/registry.js'); const L = await import('../src/pwrotate/ledger.js'); const C = await import('../src/pwrotate/credsync.js'); const KDB = await import('../src/keyvault/db.js'); const VAULT = await import('../src/security/secretVault.js'); const db = await pwDb();
const OLD = 'Old#Root1-root'; const NEW = 'Zx9#Single-Value-2026a'; const REG = path.join(tmp, 'bm-storage.json');

const box = new Map(); const k = (h, a) => `${h}|${a}`; const sent = []; const hooks = { beforeLogin: null, afterLogin: null, change: null, su: null, open: null };
const login = async (t, a, pw, say = () => {}) => { await hooks.beforeLogin?.(t, a, say); say(); const ok = box.get(k(t.host, a)) === pw; sent.push(`${t.host}|${a}|${ok}`); await hooks.afterLogin?.(t, a, ok); return ok; };
const chan = () => ({ tellsSecret: true,   // 진짜 통로처럼 값을 보내는 순간 알린다(say)
  async open(t, a, pw, o) { const r = hooks.open?.(t, a, o?.onSecret); if (r) return r; return !(await login(t, a, pw, o?.onSecret)) ? { login: 'reject' } : { login: 'ok', session: { persistent: true, family: 'linux',
    async probe(accts) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; },
    async trySu(a2, v) { hooks.su?.(a2); return box.get(k(t.host, a2)) === v ? 'ok' : 'reject'; }, async trySuDropped(a2, v) { hooks.su?.(a2); return box.get(k(t.host, a2)) === v ? 'ok' : 'reject'; },
    async change(p) { const r = hooks.change?.(t, p); if (r) return r; box.set(k(t.host, p.account), p.newValue); return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(t, a, pw, o) { return (await login(t, a, pw, o?.onSecret)) ? 'ok' : 'unknown'; } });
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), idrac: chan(), redfish: chan() })); E._resetForTest();
const base = { ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 24, batchSize: 5, concurrency: 1 }; const set = (o = {}) => St.saveSettings({ ...base, ...o }); set();
const target = (key, n, ip, exec = 'local') => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: n, hostName: n, ip, port: 22, vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec, ad: 'unknown' });
const add = (n, over = {}) => { const ip = `10.6.0.${n}`; const r = BM.saveBmServer({ name: `s${n}`, host: ip, port: 22, username: 'root', password: OLD, mounts: ['/'], enabled: true, ...over }); assert.equal(r.ok, true, JSON.stringify(r)); box.set(k(ip, 'root'), OLD); return target(`bm:${r.server.id}`, `s${n}`, ip); };
const sv = (t) => BM.listBmServersRaw().find((s) => `bm:${s.id}` === t.key); const pwOf = (t) => sv(t)?.password; const save = (t, o) => { const r = BM.saveBmServer({ ...sv(t), ...o }); assert.equal(r.ok, true, r.reason); };
async function ready(name, rows, accounts = { linuxLogin: ['root'] }, { from = OLD, to = NEW, kind = 'os', pilotCount = 5 } = {}) {
  const op = await O.createOp({ campaign: name, kind, method: 'single', singleScope: 'all', candidates: [from], accounts, pilotCount }, { by: 'alice', _targets: { rows } });
  const p = await R.startPrecheck(op.id); await p.done; const plan = await R.makePlan(op.id, { single: { values: { '*': to } } }, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan.failures || plan.errors || '')); return op;
}
const quiet = async (fn) => { const w = console.warn; const e = console.error; console.warn = () => {}; console.error = () => {}; try { return await fn(); } finally { console.warn = w; console.error = e; } };
const go = (op) => quiet(async () => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; return O.opRow(op.id); }); const re = (op) => quiet(async () => { const v = await R.startVerify(op.id, { re: true }); await v.done; return O.opRow(op.id); });
const row = (op, t) => db.get('SELECT state, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key); 
/** 이 회차의 주기 재검증을 지금으로 당긴다 — 다음 단계가 예약을 새로 잡은 때와 같다: 앞 예약의 셈(reverifyFrom · reverifyTries)과 서버마다의 ‘이 예약에서 봤다’(re_at)를 거둔다. 그대로 두면 같은 예약에서 본 서버는 다시 보지 않아(runner.reverifyOpen) ‘같은 값을 또 보내는가’ 를 가리지 못한다. 주기 재검증은 시도 창이 한참 지난 뒤(기본 하루)이므로 지난 일들의 시각도 한 시간 남짓 당긴다 — 창 안에서는 답을 받지 못한 서버를 아예 건너뛴다. */
const soon = (op) => { for (const tb of ['attempts', 'attempt_holds', 'ledger_hist', 'ledger_stale', 'reverify_sent']) db.run(`UPDATE ${tb} SET ts = ts - 3700000`); db.run('UPDATE ledger SET verified_at = verified_at - 3700000 WHERE verified_at IS NOT NULL'); db.run('UPDATE op_targets SET re_at = NULL WHERE op_id = ?', op.id); db.run("UPDATE ops SET cfg = json_remove(json_set(cfg, '$.reverifyAt', ?), '$.reverifiedAt', '$.reverifyFrom', '$.reverifyTries') WHERE id = ?", Date.now() - 1000, op.id); };
/** 화면이 보는 것(가려낸 결과를 잠깐 기억하므로 먼저 잊게 한다). */
const see = async (op) => { U.forgetView(op.id); return (await O.opView(op.id)).unsaved; }; const left = async (op) => (await see(op)).left; const memo = async (op, t) => { U.forgetView(op.id); return (await O.listOpTargets(op.id)).find((x) => x.key === t.key).detail || ''; };
/** 등록부 파일(기본 — 베어메탈)만 못 쓰는 상태(ENOSPC 흉내). */
const regFull = (file = REG) => { const mv = fs.renameSync; fs.renameSync = (x, y) => { if (y === file) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; return () => { fs.renameSync = mv; }; };

test('U1 회차 뒤 등록부 항목의 주소를 다른 장비로 고쳤으면 — 재검증도 저장도 그 장비의 비밀번호를 옛 장비의 값으로 덮지 않는다(iDRAC 도 같다)', async () => {
  const t = add(1); const op = await ready('U1', [t]); await go(op); assert.equal(pwOf(t), NEW, '전제'); assert.match(await memo(op, t), /^저장 계정 갱신\(bmstor\)$/, '저장했으면 실패라고 하지 않는다'); box.set('10.6.0.99|root', 'B-own#1'); save(t, { host: '10.6.0.99', password: 'B-own#1' });
  await re(op); assert.equal(pwOf(t), 'B-own#1'); const s = await C.syncStored({ key: t.key, host: '10.6.0.1', port: 22, channel: 'ssh' }, 'root', 'X#1'); assert.deepEqual([s.updated, s.skipped.map((x) => x.code)], [[], ['address-changed']]); assert.equal(pwOf(t), 'B-own#1');
  save(t, { host: '10.6.0.1', port: 2222, password: 'P-own#1' }); assert.equal((await C.syncStored({ key: t.key, host: '10.6.0.1', port: 22, channel: 'ssh' }, 'root', 'X#1')).skipped[0]?.code, 'address-changed', '같은 주소의 다른 SSH 포트는 다른 서버다'); assert.equal(pwOf(t), 'P-own#1');
  // 저장하지 못한 채 주소를 고친 경우 — 그 서버는 이제 다른 곳이다(셀 것도 덮을 것도 없다)
  const t2 = add(2); const op2 = await ready('U1b', [t2]); const undo = regFull(); try { await go(op2); } finally { undo(); } assert.equal(await left(op2), 1, '전제'); save(t2, { host: '10.6.0.98', password: 'C-own#1' }); assert.equal(await left(op2), 0); await re(op2); assert.equal(pwOf(t2), 'C-own#1'); assert.doesNotMatch(await memo(op2, t2), /갱신/);
  const I = await import('../src/idrac/registry.js'); assert.equal(I.addServer({ id: 'u1', name: 'u1', host: 'https://10.8.0.1', username: 'root', password: 'iA#1' }).ok, true); const pw = () => I.loadRegistry().find((x) => x.id === 'u1').password;
  assert.deepEqual((await C.syncStored({ key: 'idrac:u1', host: 'https://10.8.0.1', family: 'device' }, 'root', 'iA#2')).updated, ['idrac']); assert.equal(I.updateServer('u1', { host: 'https://10.8.0.99', username: 'root', password: 'iB#1' }).ok, true); assert.equal((await C.syncStored({ key: 'idrac:u1', host: 'https://10.8.0.1', family: 'device' }, 'root', 'iA#3')).skipped[0].code, 'address-changed'); assert.equal(pw(), 'iB#1');
  assert.equal((await C.syncStored({ key: 'idrac:u1', host: 'https://10.8.0.99:8443', family: 'device' }, 'root', 'iA#4')).skipped[0]?.code, 'address-changed', '포트가 다르다'); assert.deepEqual((await C.syncStored({ key: 'idrac:u1', host: '10.8.0.99', family: 'device' }, 'root', 'iA#5')).updated, ['idrac'], '스킴을 뺀 표기는 같은 곳이다');
});

test('U2 사람이 넣은 값은 덮지 않는다 — 재검증이 도는 동안 바꾼 값 · 저장하지 못한 채인 서버에 다시 넣은 값(맞는 값이면 끝난 것, 다르면 직접 확인할 서버로 센다)', async () => {
  const t = add(3); const op = await ready('U2', [t]); await go(op); hooks.afterLogin = async (x, a, ok) => { if (ok && x.host === '10.6.0.3') { hooks.afterLogin = null; box.set('10.6.0.3|root', 'Person#1'); save(t, { password: 'Person#1' }); } };
  await re(op); assert.equal(hooks.afterLogin, null, '전제'); assert.equal(pwOf(t), 'Person#1'); assert.equal(await left(op), 0, '저장을 확인한 뒤에 사람이 바꾼 값 — 이 회차가 말할 것이 없다');
  const t2 = add(4); const op2 = await ready('U2b', [t2]); const undo = regFull(); try { await go(op2); } finally { undo(); } assert.equal(pwOf(t2), OLD, '전제'); hooks.afterLogin = async (x, a, ok) => { if (ok && x.host === '10.6.0.4') { hooks.afterLogin = null; save(t2, { password: 'Person#2' }); } };
  await re(op2); assert.equal(pwOf(t2), 'Person#2'); let u = await see(op2); assert.deepEqual([u.again, u.hand, u.left], [0, 1, 1]); assert.match(u.text, /^저장된 비밀번호를 직접 확인할 서버 1대/); assert.match(await memo(op2, t2), /포탈의 값이 바꾼 값과 다릅니다/);
  await re(op2); assert.equal(pwOf(t2), 'Person#2', '몇 번을 눌러도'); save(t2, { password: NEW }); u = await see(op2); assert.deepEqual([u.left, u.text], [0, ''], '맞는 값을 넣었다');
});

test('U3 계정 하나는 바뀌고(포탈 저장 실패) 다른 계정이 거절된 서버 — ‘저장하지 못한 서버’ 로 세고, 재검증이 다시 저장한다 · 다시 돌려도 그 사실이 사라지지 않는다', async () => {
  const t = add(5, { username: 'svcmon' }); box.set('10.6.0.5|svcmon', OLD); const op = await ready('U3', [t], { linuxLogin: ['root'], root: true, extra: ['svcmon'] }); hooks.change = (x, p) => (p.account === 'root' ? { ok: false, code: 'policy' } : null); const undo = regFull();
  try { await go(op); assert.equal(box.get('10.6.0.5|svcmon'), NEW, '전제'); assert.equal(pwOf(t), OLD); assert.notEqual(row(op, t).state, 'changed', '전제 — 대상은 다 바뀐 것이 아니다'); const u = await see(op); assert.equal(u.again, 1); assert.match(u.text, /^바뀐 비밀번호를 포탈에 저장하지 못한 서버 1대/); assert.match(await memo(op, t), /^저장 계정 갱신 실패\(bmstor\)/);
    await re(op); assert.match(await memo(op, t), /저장 계정 갱신 실패\(bmstor\)/, '아직 못 썼다'); assert.equal(await left(op), 1); } finally { undo(); hooks.change = null; }
  await re(op); assert.equal(pwOf(t), NEW); assert.equal(await left(op), 0); assert.doesNotMatch(await memo(op, t), /갱신 실패/);
});

test('U3 · V1 거부된 비밀번호는 한 번만 나간다 — 저장하지 못한 서버라도 재검증(사람 · 주기)이 다시 보내지 않고, 포탈에도 저장하지 않는다 · 그 사실은 대상 메모에 남는다', async () => {
  const ts = [add(11), add(13)]; const t = ts[0]; const op = await ready('V1', ts); const undo = regFull(); try { await go(op); } finally { undo(); } assert.equal(await left(op), 2, '전제'); box.set('10.6.0.11|root', 'Elsewhere#1'); const rej = () => sent.filter((x) => x === '10.6.0.11|root|false').length; const b = rej();
  await re(op); assert.equal(row(op, t).state, 'check', '전제 — 원장 값이 거부됐다'); assert.doesNotMatch(await memo(op, t), /확인 안 됨/, '거부는 분명한 답이다 — ‘확인 안 됨’ 이라고 겹쳐 말하지 않는다'); assert.equal(rej() - b, 1); assert.equal(pwOf(t), OLD, '거부된 값을 포탈에 저장하지 않는다'); assert.equal(await left(op), 0, '다른 서버는 저장됐고, 거부된 뒤에는 포탈의 값이 틀렸는지 알 수 없다'); assert.match(await memo(op, t), /거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다/);
  for (let i = 0; i < 3; i += 1) await re(op); assert.equal(rej() - b, 1, '사람이 되풀이해 눌러도');
  for (let i = 0; i < 2; i += 1) { soon(op); const n = sent.length; await quiet(() => R.tick()); for (let w = 0; w < 200 && (sent.length === n || (await O.opRow(op.id)).status === 'running'); w += 1) await new Promise((r) => setTimeout(r, 10)); assert.ok(sent.length > n, '전제 — 주기 재검증이 다른 서버에는 나갔다'); }
  assert.equal(rej() - b, 1, '주기 재검증'); save(t, { password: 'Elsewhere#1' }); assert.equal(await left(op), 0, '사람이 고쳤다'); assert.equal(pwOf(ts[1]), NEW);
});

test('U4 · V4 모두 저장되면 화면도 바뀐다 — 재검증이 저장했을 때 · 사람이 직접 고쳤을 때 · 닫은 회차도 같다(글로 적어 두지 않고 볼 때 센다)', async () => {
  const ts = [6, 7].map((n) => add(n)); const op = await ready('U4', ts); let undo = regFull(); let o; try { o = await go(op); } finally { undo(); } assert.match(o.note, /포탈에 저장할 수 없어 멈췄습니다/); assert.doesNotMatch(o.note, /서버 2대/, '수는 메모에 굽지 않는다'); assert.match((await see(op)).text, /저장하지 못한 서버 2대/);
  const c1 = await quiet(() => R.closeOp(op.id)); assert.equal(c1.unsavedLeft, 2, '저장하지 못한 채 닫는다고 말한다'); assert.equal(await left(op), 2); await re(op); assert.deepEqual(ts.map(pwOf), [NEW, NEW], '닫힌 회차의 재검증도 저장한다'); assert.deepEqual([(await see(op)).left, (await see(op)).text], [0, '']);
  const t = add(8); const op2 = await ready('U4b', [t]); undo = regFull(); try { await go(op2); } finally { undo(); } save(t, { password: NEW }); const c = await quiet(() => R.closeOp(op2.id)); assert.equal(c.unsavedLeft || 0, 0, '사람이 직접 고쳤다'); assert.equal(await left(op2), 0);
});

const light = (t) => ({ key: t.key, host: t.ip, port: 22, channel: 'ssh', family: 'linux' }); const seenOf = (t, a = 'root') => db.get('SELECT seen FROM ledger WHERE key = ? AND account = ?', t.key, a)?.seen; const kept = (op, t, a) => L.seenStored(L.seenFor(seenOf(t, a), op.id));   // 포탈에 적은 것을 확인했다고 적혀 있는가

test('U5 · V3 원장에 확정하는 문장이 ‘바꾸기 전 포탈의 값’ 의 지문을 함께 적는다 — 그 직후 꺼져도 남는다 · 저장을 확인하면 비운다 · 저장할 것이 없는 서버에는 적지 않는다', async () => {
  const t = add(9); const op = await ready('U5', [t]); const commit = fs.renameSync; let at = null;
  fs.renameSync = (x, y) => { if (y === REG && at === null) at = [seenOf(t), db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).n]; return commit(x, y); };
  try { await go(op); } finally { fs.renameSync = commit; } assert.deepEqual(at, [`${op.id}|${await L.fingerprint(OLD)}`, 1], '등록부에 쓰는 순간 — 이미 적혀 있다'); assert.doesNotMatch(String(at[0]), /Old#/, '값이 아니라 지문'); assert.equal(kept(op, t), true, '저장했다'); assert.equal(await left(op), 0);
  assert.equal(await U.seenBefore(light(t), 'nobody'), ''); assert.equal(await U.seenBefore({ ...light(t), key: 'bm:none', host: '10.6.0.201' }, 'root'), ''); assert.equal(await U.seenBefore({ ...light(t), key: 'bm:none' }, 'root'), await L.fingerprint(NEW), '번호가 사라졌어도 같은 주소로 다시 등록된 항목은 그 서버의 저장 자리다'); assert.equal(await U.seenBefore({ ...light(t), host: '10.6.0.200' }, 'root'), '', '저장할 것이 없다'); assert.equal(await U.seenBefore(light(t), 'root'), await L.fingerprint(NEW));
  // 확정한 직후 꺼짐(저장 전) — 다시 떠서 검증 · 재검증을 누르면 저장된다. 계정이 둘이고 포탈이 쓰는 계정이 먼저 확정된 서버(나머지는 결과를 모름)도 같다
  const t2 = add(14, { username: 'svcmon' }); box.set('10.6.0.14|svcmon', OLD); const op2 = await ready('U5 꺼짐', [t2], { linuxLogin: ['root'], root: true, extra: ['svcmon'] }); const undo = regFull(); try { await go(op2); } finally { undo(); } assert.equal(pwOf(t2), OLD, '전제');
  db.run("UPDATE op_targets SET state = 'sent', detail = '' WHERE op_id = ?", op2.id); db.run("UPDATE ops SET status = 'running' WHERE id = ?", op2.id); R._resetRunnerForTest(); await quiet(() => R.recover()); assert.equal(await left(op2), 1, '메모가 없어도 안다');
  await quiet(async () => (await R.startVerify(op2.id)).done); await re(op2); assert.equal(row(op2, t2).state, 'changed'); assert.equal(pwOf(t2), NEW); assert.equal(await left(op2), 0);
  // 저장한 직후 꺼짐(지문만 남음) — 다음 실행이 비운다 · 이미 같은 값이면 메모에 말할 것이 없다
  db.run('UPDATE ledger SET seen = ? WHERE key = ?', L.seenMark(op.id, 'fp'), t.key); assert.equal(await left(op), 0); db.run("UPDATE op_targets SET detail = '' WHERE op_id = ?", op.id); await re(op); assert.equal(kept(op, t), true); assert.doesNotMatch(await memo(op, t), /갱신/);   // 앞서 저장했다는 메모는 재검증이 지우지 않는다(지난 일이다) — 새로 붙는지만 본다
  // 바꾸는 사이 예정 값이 원장에서 사라져도 보낸 값으로 확정하고 포탈에도 저장한다 — 서버에 들어간 값을 잃지 않는다
  const t3 = add(12); const op3 = await ready('U5b', [t3]); hooks.change = (x) => { if (x.host === '10.6.0.12') db.run('UPDATE ledger SET plan = NULL, plan_op = NULL WHERE key = ?', t3.key); return null; }; try { await go(op3); } finally { hooks.change = null; } assert.equal(box.get('10.6.0.12|root'), NEW, '전제'); assert.equal((await L.currentValue(t3.key, 'root')).value, NEW); assert.equal(pwOf(t3), NEW); assert.equal(await left(op3), 0);
});

/** 키볼트 저장소를 못 읽는 상태로 만들고 되살리는 함수를 돌려준다. */
const vaultBroken = async () => { const DB = path.join(tmp, 'keyvault.db'); const put = (b) => { KDB._resetVaultDbForTest(); for (const x of ['-wal', '-shm']) fs.rmSync(DB + x, { force: true }); fs.writeFileSync(DB, b); VAULT.saveSecretsPolicy({ mode: 'plain' }); BM.listBmServersRaw(); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); BM.listBmServersRaw(); }; KDB._resetVaultDbForTest(); const g = fs.readFileSync(DB); put('garbage'.repeat(3000)); return () => { put(g); }; };
test('V2 확정할 때 키볼트를 못 읽었으면 ‘저장할 것이 없다’ 가 아니다 — 저장소가 돌아오면 다시 저장한다 · 못 읽는 동안에도 센다 · 그 사이 사람이 넣은 값은 덮지 않는다', async () => {
  const [t, t2] = [add(15), add(16)]; const op = await ready('V2', [t, t2]); let fix = null; hooks.change = (x, p) => { box.set(k(x.host, p.account), p.newValue); return (async () => { if (!fix) fix = await vaultBroken(); return { ok: true }; })(); };
  try { await go(op); assert.ok(sv(t).vaultIssue, '전제 — 못 읽는다'); assert.equal(box.get('10.6.0.15|root'), NEW); assert.equal(seenOf(t), `${op.id}|?`); assert.equal((await see(op)).again, 2); assert.match(await memo(op, t), /저장 계정 갱신 실패\(bmstor\)/); } finally { hooks.change = null; await quiet(async () => fix?.()); }
  assert.deepEqual([pwOf(t), sv(t).vaultIssue], [OLD, undefined], '전제 — 되살렸다(옛 값)'); assert.equal((await see(op)).again, 2, '사전 점검에서 통했던 값이다'); save(t2, { password: 'Person#5' }); assert.deepEqual([(await see(op)).again, (await see(op)).hand], [1, 1]);
  await re(op); assert.deepEqual([pwOf(t), pwOf(t2)], [NEW, 'Person#5']); assert.equal(await left(op), 1);
  const back = await vaultBroken(); try { assert.equal(sv(t).vaultIssue !== undefined, true, '전제'); assert.equal((await see(op)).unread, 1, '저장을 확인한 서버를 지금 못 읽는 것 — 저장 못 함으로 세지 않는다'); assert.match((await see(op)).text, /읽지 못해 확인하지 못한 서버 1대/); } finally { await quiet(back); }
});

test('V6 이 칸이 없던 판에서 올라온 회차 — 포탈에 이전 값이 남아 있으면 저장하지 못한 것이고, 재검증이 저장한다 · 다른 값이면 사람이 바꾼 것이다', async () => {
  const [t, t2] = [add(17), add(18)]; const op = await ready('V6', [t, t2]); const undo = regFull(); try { await go(op); } finally { undo(); } db.run('UPDATE ledger SET seen = NULL WHERE key IN (?, ?)', t.key, t2.key); db.run("UPDATE op_targets SET detail = '저장 계정 갱신 실패(bmstor)' WHERE op_id = ?", op.id); save(t2, { password: 'Person#6' });
  assert.deepEqual([(await see(op)).again, (await see(op)).left], [1, 1]); assert.equal(await memo(op, t2), '', '앞 판이 메모에 적어 둔 실패는 지금 판정으로 바뀐다'); await re(op); assert.deepEqual([pwOf(t), pwOf(t2)], [NEW, 'Person#6']); assert.equal(await left(op), 0);
});

test('두 회차가 같은 서버를 바꿨다 — 뒤 회차가 저장했으면 앞 회차는 말할 것이 없고, 앞 회차의 재검증이 뒤 회차의 값을 덮지 않는다', async () => {
  const t = add(19); const a = await ready('두 회차 1', [t]); const undo = regFull(); try { await go(a); } finally { undo(); } await quiet(() => R.closeOp(a.id)); assert.equal(await left(a), 1, '전제'); const NEW2 = 'Qq7#Second-Value-2026b'; const b = await ready('두 회차 2', [t], { linuxLogin: ['root'] }, { from: NEW, to: NEW2 }); await go(b); assert.equal(pwOf(t), NEW2, '전제');
  assert.deepEqual([await left(a), await left(b)], [0, 0]); await re(a); assert.equal(pwOf(t), NEW2);
});

const guestRow = (n) => { box.set(`10.8.0.${n}|root`, OLD); return { ...target(`vm:vm-${n}`, `v${n}`, `10.8.0.${n}`), kind: 'vm-linux', channel: 'guest', port: 0, moref: `vm-${n}` }; };
test('V5 VM 게스트 — 모아 쓰기가 끝내 실패하면 ‘저장하지 못함’ 으로 세고(‘갱신’ 이라고 하지 않는다) 재검증이 저장한다 · 게스트 설정에 못 쓰는 포탈은 시작하지 않는다', async () => {
  const G = await import('../src/gpu/settings.js'); const GF = path.join(tmp, 'gpu-guest.json'); G.saveGpuGuestSettings({ enabled: true, vcenters: { vc1: { username: 'root', password: OLD, vms: {} } } }); const rows = [1, 2].map(guestRow); const pw = () => rows.map((r) => G.resolveVmCreds(G.loadGpuGuestSettings(), 'vc1', r.key.slice(3), false)?.password);
  const op = await ready('V5', rows); const undo = regFull(GF); try { await go(op); assert.deepEqual(pw(), [OLD, OLD], '전제'); const u = await see(op); assert.equal(u.again, 2, '한 번 못 적은 줄은 저장된 것이 아니다'); assert.equal(await memo(op, rows[0]), '저장 계정 갱신 실패(gpu-guest)'); await quiet(async () => { C.flushGuestCopies(); C.flushGuestCopies(); }); assert.equal((await see(op)).again, 2, '줄에서 버린 뒤에도'); } finally { undo(); }
  await re(op); assert.deepEqual(pw(), [NEW, NEW]); assert.equal(await left(op), 0); assert.match(await memo(op, rows[0]), /^저장 계정 갱신\(gpu-guest\)/); assert.deepEqual(rows.map((r) => kept(op, r)), [true, true]);
  const op0 = fs.openSync; const more = [guestRow(3)]; const op2 = await ready('V5 문턱', more); fs.openSync = (p, f, ...r) => { if (p === GF && f === 'r+') throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); return op0(p, f, ...r); }; const n = sent.length;
  try { await assert.rejects(quiet(() => R.startWave(op2.id, { by: 'alice', ackAttention: true })), (e) => e.status === 409 && e.code === 'PW_STORE' && /1대의 바꾼 비밀번호를 포탈에 저장할 수 없어 바꾸지 않았습니다/.test(e.message)); } finally { fs.openSync = op0; } assert.equal(sent.length, n, '로그인도 하지 않는다'); assert.equal(box.get('10.8.0.3|root'), OLD);
});

const I = await import('../src/idrac/registry.js'); const INEW = 'Zx9#Sv2026aQwTr7kB'; const IREG = () => path.join(tmp, fs.readdirSync(tmp).find((f) => /^idrac.*\.json$/.test(f)));
const idracRow = (i) => { const host = `https://10.9.${i >> 8}.${i & 255}`; box.set(k(host, 'root'), OLD); return { ...target(`idrac:v${i}`, `v${i}`, host), kind: 'idrac', family: 'device', channel: 'idrac', port: 443, account: 'root' }; };
test('V7 · V8 iDRAC — 저장하지 못한 서버가 생기면 그 묶음에서 멈춘다(끝까지 바꾸지 않는다) · 가려내기는 등록부를 한 번만 읽고 양보한다 · 등록부에 못 쓰면 시작하지 않는다', async () => {
  const N = 300; I.importServers(Array.from({ length: N }, (_, i) => ({ id: `v${i}`, name: `v${i}`, host: `https://10.9.${i >> 8}.${i & 255}`, username: 'root', password: OLD, vcenterId: 'vc1' })), 'merge'); const rows = Array.from({ length: 25 }, (_, i) => idracRow(i)); const F = IREG(); const accounts = { device: 'root' };
  set({ batchSize: 5 }); const op = await ready('V7', rows, accounts, { kind: 'idrac', to: INEW, pilotCount: 25 }); assert.equal((await O.opRow(op.id)).cfg.settings.batchSize, 5); const undo = regFull(F); let o; try { o = await go(op); } finally { undo(); set(); } const changed = () => rows.filter((r) => box.get(k(r.ip, 'root')) === INEW).length;
  assert.equal(changed(), 5, '첫 묶음에서 멈췄다'); assert.match(o.note, /포탈에 저장할 수 없어 멈췄습니다/); assert.equal((await see(op)).again, 5);
  const rf = fs.readFileSync; let reads = 0; fs.readFileSync = (p, ...a) => { if (p === F) reads += 1; return rf(p, ...a); }; try { await U.unsavedOf(await O.opRow(op.id)); } finally { fs.readFileSync = rf; } assert.ok(reads <= 1, `등록부를 ${reads}번 읽었다`);
  await re(op); assert.equal(await left(op), 0); assert.equal(I.loadRegistry().filter((s) => s.password === INEW).length, 5);
  const op0 = fs.openSync; fs.openSync = (p, f, ...r) => { if (p === F && f === 'r+') throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); return op0(p, f, ...r); }; try { await assert.rejects(quiet(() => R.startWave(op.id, { by: 'alice', ackAttention: true })), (e) => e.code === 'PW_STORE'); } finally { fs.openSync = op0; } assert.equal(changed(), 5);
});

test('가려내기는 이벤트 루프를 오래 잡지 않는다 — 묶음(400대)마다 끊어 읽고 시간 기준으로 양보한다 · 화면은 잠깐 같은 답을 쓰고 실행이 끝나면 잊는다', async () => {
  const src = (await import('./_stripComments.js')).stripComments(fs.readFileSync(new URL('../src/pwrotate/unsaved.js', import.meta.url), 'utf8')); assert.match(src, /const pause = createYielder\(\)/); assert.match(src, /for \(const r of mineOf\([^\n]*\n\s*await pause\(\);/);
  const t = add(22); const op = await ready('기억', [t]); const undo = regFull(); try { await go(op); } finally { undo(); } const o = await O.opRow(op.id); U.forgetView(op.id); const p1 = U.unsavedView(o); assert.equal(U.unsavedView(o), p1, '도는 동안 하나만'); await p1; assert.equal(U.unsavedView(o), p1); await re(op); assert.notEqual(U.unsavedView(o), p1, '실행이 끝나면 새로 견준다'); assert.equal((await U.unsavedView(o)).size, 0);
});

test('자동 갱신을 끈 회차 — 저장하지 않은 것이 정상이므로 세지 않는다', async () => {
  const t = add(23); set({ credSync: false }); try { const op = await ready('갱신 끔', [t]); await go(op); assert.equal(pwOf(t), OLD); assert.equal(box.get('10.6.0.23|root'), NEW); assert.deepEqual([(await see(op)).left, (await see(op)).text], [0, '']);
    // 재검증이 통해도 저장하지 않는다 — 끈 것은 ‘검증 뒤 포탈 저장 계정 갱신’ 이다
    await re(op); assert.match(await memo(op, t), /재검증 통과/); assert.doesNotMatch(await memo(op, t), /저장 계정 갱신/); assert.equal(pwOf(t), OLD); } finally { set(); }
});

/**
 * 가짜 엣지 — 큐에서 꺼내 시작 승인을 받고 돌린 뒤 등록부 갱신 요약을 돌려준다. bad(job) = 못 적은 서버 key 들(root 계정 · null = 이 칸을 모르는 옛 엣지).
 * disk = 엣지 등록부 흉내(대상 → root 의 값 · 없으면 OLD) — 재검증은 실제 작업자와 같은 규칙으로 가린다(중앙이 준 지문에 있는 값만 덮는다).
 */
const disk = new Map(); const diskOf = (key) => disk.get(key) ?? OLD;
const wrote = (j, targets, results, b) => { const c = { updated: 0, skipped: 0, failed: 0, reasons: {}, unsaved: b ? b.filter((key) => !targets.some((t) => t.key === key)).map((key) => ({ key, account: 'root', code: 'write-failed' })) : [] };
  for (const r of results) for (const a of r.accounts || []) { if (a.account !== 'root' || a.state !== 'changed') continue; const t = targets.find((x) => x.key === r.key); const v = j.kind === 'change' ? t.plan.root : t.verify.find((x) => x.account === 'root')?.value; const at = L.edgeMark(j.secretArgs.markKey, diskOf(r.key));
    if (b && t.over) { if (diskOf(r.key) === v) continue; if (!(t.over.root || []).includes(at)) { c.unsaved.push({ key: r.key, account: 'root', code: 'differs' }); continue; } }
    if (b && !b.includes(r.key) && diskOf(r.key) !== v) (c.was ||= []).push({ key: r.key, account: 'root', at });   // 저장하면서 밀어낸 값
    if (b === null || b.includes(r.key)) { c.failed += 1; c.reasons['write-failed'] = c.failed; if (b) c.unsaved.push({ key: r.key, account: 'root', code: 'write-failed', at }); continue; } disk.set(r.key, v); c.updated += 1; }
  if (b === null) delete c.unsaved; return c; };
const edge = (agent, bad, log = [], say = () => null) => { const iv = setInterval(async () => { const [j] = E.takeEdgeJobs(agent, { startAck: true }); if (!j) return; if (!E.startEdgeJob(j.id, agent).go) return; const targets = j.args.targets.map((t) => ({ ...t, ...j.secretArgs.targets[t.key] })); const results = await X.runBatch({ mode: j.kind, targets }, { concurrency: 2, onSent: async () => {} });
  const said = say(); const credsync = j.kind === 'precheck' ? null : { ...wrote(j, targets, results, bad(j)), ...(said ? { unsaved: said } : {}) }; log.push({ kind: j.kind, args: j.args, over: Object.fromEntries(targets.map((t) => [t.key, t.over])), markKey: j.secretArgs.markKey, updated: credsync?.updated }); E.completeEdgeJob(j.id, agent, { ok: true, results, ...(credsync ? { credsync } : {}) }); }, 5); return () => clearInterval(iv); };

test('U6 법인 엣지가 자기 등록부에 적지 못한 서버 — 서버마다 적고 재검증이 다시 저장하게 한다 · 저장되면 지운다 · 멈춘 까닭은 다른 법인의 요약에 밀려나지 않는다', async () => {
  const es = ['e1', 'e2', 'e3', 'e4', 'e5']; const rows = es.flatMap((a, i) => [1, 2].map((n) => { const ip = `10.7.${i}.${n}`; box.set(k(ip, 'root'), OLD); return target(`x:${a}-${n}`, `${a}-${n}`, ip, `edge:${a}`); })); let full = true; let said = null; const log = []; const stop = es.map((a) => edge(a, (j) => (a === 'e5' && full && j.kind !== 'precheck' ? ['x:e5-1'] : []), a === 'e5' ? log : [], () => (a === 'e5' ? said : null)));
  try { const op = await ready('U6', rows.map((r) => ({ ...r, vcenterId: r.key.slice(2, 4), corp: r.key.slice(2, 4), corpName: r.key.slice(2, 4) }))); let o = await go(op); const u = await see(op); assert.deepEqual([u.edge, u.left], [1, 1]); assert.match(u.text, /^바뀐 비밀번호를 포탈에 저장하지 못한 서버 1대/); assert.match(o.note, /‘e5’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해/); assert.match(await memo(op, rows[8]), /^저장 계정 갱신 실패\(법인 엣지 e5 — 등록부에 쓰지 못함\)/); assert.doesNotMatch(await memo(op, rows[9]), /갱신 실패/);
    assert.equal(log.at(-1).over['x:e5-1'], undefined, '변경 묶음은 언제나 저장한다'); await re(op); assert.equal(await left(op), 1, '엣지가 아직 못 썼다'); full = false; o = await re(op); assert.deepEqual([await left(op), disk.get('x:e5-1')], [0, NEW]); assert.doesNotMatch(await memo(op, rows[8]), /갱신 실패/); await re(op); assert.equal(log.at(-1).updated, 0, '이미 그 값이면 엣지도 다시 쓰지 않는다');
    assert.doesNotMatch(JSON.stringify([log.at(-1).args, log.at(-1).over]), new RegExp(`${NEW}|${OLD}`), '덮어도 되는 값은 지문으로만 보낸다');
    // 그 뒤 엣지 등록부만 옛 값으로 되돌아갔다 — 그 재검증이 바로 다시 저장한다(3.122 와 같다. 알리기만 하던 판은 자동 재검증이 한 번뿐이라 옛 값이 그대로 남았다 — 재현)
    disk.set('x:e5-1', OLD); await re(op); assert.deepEqual([disk.get('x:e5-1'), await left(op)], [NEW, 0]);
    // 사람이 엣지에 넣은 값은 몇 번을 재검증해도 덮지 않는다(3.122 와 앞 판은 덮었다 — 재현) — 직접 확인할 서버로 세고, 맞게 고치면 지워진다
    disk.set('x:e5-1', 'Person#7'); for (let i = 0; i < 2; i += 1) { await re(op); assert.equal(disk.get('x:e5-1'), 'Person#7'); const h = await see(op); assert.deepEqual([h.hand, h.edge, h.left], [1, 0, 1]); assert.match(h.text, /^저장된 비밀번호를 직접 확인할 서버 1대 — 포탈\(또는 법인 엣지\)/); assert.match(await memo(op, rows[8]), /법인 엣지의 비밀번호가 바꾼 값과 다름\(법인 엣지 e5/); }
    disk.set('x:e5-1', NEW); await re(op); assert.equal(await left(op), 0);
    said = [{ key: 'x:e4-1', account: 'root', code: 'differs' }]; await re(op); assert.equal(await left(op), 0, '남의 서버(e4)를 꼽은 것은 받지 않는다'); assert.equal(typeof log.at(-1).markKey, 'string'); said = [{ key: 'x:e5-1', account: 'root', code: 'unreadable' }]; await re(op); assert.deepEqual([(await see(op)).unread, await left(op)], [1, 0]);
  } finally { for (const f of stop) f(); }
});

test('U6 이전 값을 원장이 모르는 계정(다른 계정으로 들어가 바꾼 계정) — 엣지가 알려 온 ‘바꾸기 직전에 있던 값’ 의 지문으로 가린다: 적지 못했을 때도, 저장이 끝난 뒤 그 값으로 되돌아갔을 때도', async () => {
  const t = target('x:n-1', 'n-1', '10.7.8.3', 'edge:en'); box.set('10.7.8.3|root', OLD); let full = true; let said = null; const stop = edge('en', (j) => (full && j.kind !== 'precheck' ? [t.key] : []), [], () => said); disk.set(t.key, 'Unknown#1');   // 엣지에 저장된 값은 로그인에 쓴 값도, 원장이 아는 값도 아니다
  const at = () => db.get('SELECT edge_unsaved AS v FROM op_targets WHERE key = ?', t.key).v;
  try { const op = await ready('U6 모름', [t]); await go(op); const first = at(); assert.equal(first, '{"root":"write-failed"}'); said = [{ key: t.key, account: 'root', code: 'unreadable' }]; await re(op); assert.equal(at(), first, '읽지 못한 회신은 ‘적지 못함’ 을 덮지 않는다'); assert.equal((await see(op)).edge, 1);
    said = [{ key: t.key, account: 'root', code: 'registry-unreadable' }]; await re(op); assert.equal(at(), '{"root":"registry-unreadable"}'); said = null; full = false; await re(op); assert.deepEqual([disk.get(t.key), await left(op), at()], [NEW, 0, '']);
    disk.set(t.key, 'Unknown#1'); await re(op); assert.deepEqual([disk.get(t.key), await left(op)], [NEW, 0], '저장이 끝난 뒤 바꾸기 전의 값으로 되돌아갔다'); disk.set(t.key, 'Person#8'); await re(op); assert.deepEqual([disk.get(t.key), (await see(op)).hand], ['Person#8', 1], '지나온 적 없는 값은 덮지 않는다');
    // 한 번에 저장된 서버도 같다 — 밀어낸 값을 알리지 않던 판은 백업으로 되돌아간 옛 값을 ‘사람이 넣은 값’ 이라 했다(재현)
    const t2 = target('x:n-2', 'n-2', '10.7.8.4', 'edge:en'); box.set('10.7.8.4|root', OLD); disk.set(t2.key, 'Unknown#2'); const op2 = await ready('U6 모름 둘', [t2]); await go(op2); assert.deepEqual([disk.get(t2.key), await left(op2)], [NEW, 0], '전제'); disk.set(t2.key, 'Unknown#2'); await re(op2); assert.deepEqual([disk.get(t2.key), await left(op2)], [NEW, 0]); assert.doesNotMatch(String(db.get('SELECT past FROM ledger WHERE key = ?', t2.key).past), /Unknown/); } finally { stop(); }
});

test('U6 엣지의 회신으로만 지운다 — 어느 서버를 못 적었는지 말하지 않은 회신(옛 판)은 지우지 않는다 · 로그인이 통하지 않은 서버는 저장한 것이 아니고 다시 보내지도 않는다 · 묶음에 없던 서버는 받지 않는다', async () => {
  const t = target('x:f-1', 'f-1', '10.7.8.1', 'edge:ef'); box.set('10.7.8.1|root', OLD); let ans = ['x:f-1', 'x:someone-else']; const stop = edge('ef', (j) => (j.kind === 'precheck' ? [] : ans));
  try { const op = await ready('U6 회신', [t]); await go(op); assert.deepEqual(db.all("SELECT key, edge_unsaved FROM op_targets WHERE op_id = ? AND edge_unsaved != ''", op.id).map((r) => [r.key, r.edge_unsaved]), [['x:f-1', '{"root":"write-failed"}']]); ans = null; await re(op); assert.equal(await left(op), 1, '어느 서버를 못 적었는지 말하지 않은 회신'); ans = []; box.set('10.7.8.1|root', 'Else#1'); await re(op); const u = await see(op); assert.deepEqual([u.edge, u.left], [0, 0], '로그인이 통하지 않았다 — 엣지는 저장하지 않았다'); assert.match(await memo(op, t), /거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다/);
    const n = sent.length; await assert.rejects(quiet(() => R.startVerify(op.id, { re: true })), /재검증할 서버가 없습니다/); assert.equal(sent.length, n); } finally { stop(); }
});

test('U6 · V9 엣지 요약은 엣지마다 하나 — 묶음을 나눠도 더하고, 엣지가 둘이어도 수가 사라지지 않는다 · 다시 답한 엣지의 앞 요약은 남기지 않는다 · 옛 엣지의 실패가 먼저다', async () => {
  const as = ['g1', 'g2', 'g3', 'g4', 'g5']; const rows = as.flatMap((a, i) => [1, 2].map((n) => { box.set(k(`10.7.${20 + i}.${n}`, 'root'), OLD); return target(`x:${a}-${n}`, `${a}-${n}`, `10.7.${20 + i}.${n}`, `edge:${a}`); })); let bad = true; const stops = as.map((a) => edge(a, (j) => (j.kind === 'precheck' ? [] : a === 'g5' ? (bad ? null : []) : [])));
  try { set({ batchSize: 10 }); const op = await ready('V9', rows, undefined, { pilotCount: 20 }); let o = await go(op); assert.match(o.note, /법인 엣지 ‘g5’ 저장 계정 — 갱신 0, 건너뜀 0, 실패 2\(등록부에 쓰지 못함 2\)/, o.note); assert.ok(o.note.indexOf('‘g5’ 저장 계정') < o.note.indexOf('4곳'), `실패가 먼저 — ${o.note}`); assert.match(o.note, / · 법인 엣지 4곳 저장 계정 — 갱신 8, 건너뜀 0$/, '넷이 넘으면 모아서(잘려 사라지지 않게)');
    bad = false; o = await re(op); assert.match(o.note, /법인 엣지 ‘g5’ 저장 계정 — 갱신 2, 건너뜀 0$/, o.note); assert.doesNotMatch(o.note, /실패 2|4곳/, '모두 저장한 뒤에는 앞 요약을 남기지 않는다');
    const two = await ready('V9 둘', ['g1', 'g2'].map((a, i) => { box.set(k(`10.7.3${i}.1`, 'root'), OLD); return target(`x:h-${a}`, `h-${a}`, `10.7.3${i}.1`, `edge:${a}`); })); o = await go(two); for (const a of ['g1', 'g2']) assert.match(o.note, new RegExp(`법인 엣지 ‘${a}’ 저장 계정 — 갱신 1, 건너뜀 0`), o.note); o = await re(two); for (const a of ['g1', 'g2']) assert.equal(o.note.split(`‘${a}’`).length, 1, `이번에 저장할 것이 없었다 — ${o.note}`); } finally { set(); for (const f of stops) f(); }
  const { addCredSync, credSyncNote } = await import('../src/pwrotate/sanitize.js'); const one = { updated: 2, skipped: 1, failed: 0, reasons: { 'shared-cred': 1 } }; assert.equal(credSyncNote(addCredSync(addCredSync(null, one), one), 'a'), '법인 엣지 ‘a’ 저장 계정 — 갱신 4, 건너뜀 2(공통 계정으로 접속하는 서버 2)'); assert.doesNotMatch(credSyncNote({ ...one, failed: 1 }, 'a'), / · /, '메모를 나누는 글자를 쓰지 않는다');
  assert.equal(credSyncNote(addCredSync(null, { updated: 0, skipped: 0, failed: 1, reasons: { 'write-failed': 1 }, unsaved: [{ key: 'k', account: 'root', code: 'write-failed' }] }), 'a'), '', '서버마다 세는 것은 메모에 또 적지 않는다');
});

test('U6 엣지 쪽 — 재검증은 중앙이 준 지문에 있는 값만 덮고 나머지는 알린다 · 로그인을 확인하는 사이 사람이 다시 저장한 값은 덮지 않는다 · 못 적은 서버 · 계정과 까닭 코드 · 지문만 돌려준다(값 없음)', async () => {
  const a = add(20); const b = add(21); const row2 = (t) => ({ key: `bm:central-${t.name}`, host: t.ip, port: 22, channel: 'ssh', family: 'linux' }); const targets = [row2(a), row2(b)]; const results = targets.map((t) => ({ key: t.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] })); const markKey = 'mark-key-1'; const M = (...v) => ({ root: v.map((x) => (x ? L.edgeMark(markKey, x) : '')) });
  const secrets = (over) => Object.fromEntries(targets.map((t) => [t.key, { verify: [{ account: 'root', value: 'Edge#New1' }], ...(over ? { over } : {}) }])); const run = (over, o = {}) => C.syncEdgeStored({ mode: 'verify', targets, results, secrets: secrets(over), enabled: true, markKey, ...o }); const un = (r) => r.unsaved.map((u) => [u.key, u.code]);
  save(b, { password: 'Person#9' }); let r = await run(M(OLD)); assert.deepEqual([pwOf(a), pwOf(b), un(r), r.updated], ['Edge#New1', 'Person#9', [[targets[1].key, 'differs']], 1]); assert.deepEqual(r.was, [{ key: targets[0].key, account: 'root', at: L.edgeMark(markKey, OLD) }], '밀어낸 값의 지문(저장한 서버만)'); assert.deepEqual((await C.syncEdgeStored({ mode: 'change', targets, results, secrets: Object.fromEntries(targets.map((t) => [t.key, { plan: { root: 'Edge#New1' } }])), enabled: true, markKey })).was, [{ key: targets[1].key, account: 'root', at: L.edgeMark(markKey, 'Person#9') }], '변경 묶음 — 이미 그 값인 서버(a)는 밀어낸 것이 없다'); save(b, { password: 'Person#9' }); r = await run(M(OLD)); assert.deepEqual([un(r), r.updated, r.skipped, r.failed], [[[targets[1].key, 'differs']], 0, 0, 0], '이미 그 값인 서버(a)는 알리지 않는다 · 셈에도 넣지 않는다');
  for (const over of [{}, { root: 'Person#9' }, { root: [] }]) assert.deepEqual([un(await run(over)), pwOf(b)], [[[targets[1].key, 'differs']], 'Person#9'], '지문이 없으면 덮어도 되는 값이 없다'); assert.deepEqual([un(await run(M('Person#9'), { markKey: '' })), pwOf(b)], [[[targets[1].key, 'differs']], 'Person#9'], '열쇠가 없으면 견줄 수 없다');
  // 비운 칸(iDRAC — 등록만 된 서버) · 값을 못 읽는 서버 — 적지 못했다고 알려 온 계정('')만 채운다
  const I = await import('../src/idrac/registry.js'); assert.equal(I.addServer({ id: 'e-empty', name: 'e-empty', host: 'https://10.8.0.77', username: 'root', password: 'iOld#1' }).ok, true); for (const host of ['https://10.8.0.78', 'https://10.8.0.77']) I.updateServer('e-empty', { host, username: 'root' }); const ipw = () => I.loadRegistry().find((x) => x.id === 'e-empty').password || ''; assert.equal(ipw(), '', '전제 — 주소를 옮기면 비밀번호를 버린다');
  const it = { key: 'idrac:c-77', host: 'https://10.8.0.77', channel: 'idrac', family: 'device' }; const irun = (over) => C.syncEdgeStored({ mode: 'verify', targets: [it], results: [{ key: it.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [it.key]: { verify: [{ account: 'root', value: 'iNew#1' }], over } }, enabled: true, markKey }); assert.deepEqual([un(await irun(M(OLD))), ipw()], [[], ''], '비워 둔 칸은 그대로 둔다'); await irun(M(OLD, '')); assert.equal(ipw(), 'iNew#1');
  save(b, { password: 'Lock#1' }); const fix = await vaultBroken(); try { assert.deepEqual(un(await quiet(() => run(M(OLD)))).map((x) => x[1]), ['unreadable', 'unreadable'], '못 읽은 것은 ‘다름’ 이 아니다'); } finally { await quiet(async () => fix()); } assert.equal(pwOf(b), 'Lock#1');
  // 판정과 저장 사이에 사람이 바꾼 값 — 저장 직전에 다시 본다
  save(b, { password: OLD }); r = await run(M(OLD), { _sync: async (...x) => { save(b, { password: 'Late#1' }); return C.syncStored(...x); } }); assert.deepEqual([pwOf(b), un(r), r.reasons], ['Late#1', [[targets[1].key, 'differs']], { 'changed-meanwhile': 1 }]);
  save(b, { password: OLD }); const seen = await C.edgeStoredSeen(targets.map((t) => ({ ...t, ...secrets()[t.key] })));   // 첫 검증(지문 없음) — 작업자는 대상에 비밀을 합친 뒤 묻는다
  save(b, { password: 'Person#3' }); r = await run(null, { seen }); assert.equal(pwOf(b), 'Person#3'); assert.equal(r.reasons['changed-meanwhile'], 1);
  save(b, { password: OLD }); const undo = regFull(); try { r = await quiet(() => run(null)); } finally { undo(); } assert.deepEqual(r.unsaved, [{ key: targets[1].key, account: 'root', code: 'write-failed', at: L.edgeMark(markKey, OLD) }]); assert.doesNotMatch(JSON.stringify(r), /Edge#|Person#|Old#/); assert.equal(/Edge#|Old#/.test(JSON.stringify([...seen.values()])), false, '본 값은 지문으로만');
});

test('U6 한 주소에 줄이 둘인 서버 — 재검증이 **덮은 줄**의 값만 ‘밀어낸 값’ 으로 알린다(7차 재현 — 덮지 않은 줄의 값까지 알리던 판은 중앙이 그것을 지나온 값으로 적어, 다음 재검증이 사람이 넣은 값이나 주소가 겹친 다른 VM 의 하나뿐인 값을 덮었다). 못 적었을 때 알리는 값도 같다', async () => {
  const markKey = 'mark-key-2'; const M = (v) => L.edgeMark(markKey, v); const edge2 = (t, over) => C.syncEdgeStored({ mode: 'verify', targets: [t], results: [{ key: t.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [t.key]: { verify: [{ account: 'root', value: 'Edge#New2' }], over: { root: over } } }, enabled: true, markKey });
  for (const [n, first, second] of [[23, OLD, 'Person#23'], [24, 'Person#23', OLD]]) {
    const two = [add(n, { password: first }), add(n, { name: `s${n}b`, password: second })]; const t = { key: `bm:central-${n}`, host: `10.6.0.${n}`, port: 22, channel: 'ssh', family: 'linux' }; const [mine, theirs] = first === OLD ? two : [two[1], two[0]]; const own = { key: t.key, account: 'root', at: M(OLD) };
    const undo = regFull(); let r; try { r = await quiet(() => edge2(t, [M(OLD)])); } finally { undo(); } assert.deepEqual([r.unsaved, r.was, pwOf(mine), pwOf(theirs)], [[{ ...own, code: 'write-failed' }], [], OLD, 'Person#23'], `등록부에 못 씀 · ${n}`);
    r = await edge2(t, [M(OLD), '']); assert.deepEqual([pwOf(mine), pwOf(theirs), r.unsaved, r.was], ['Edge#New2', 'Person#23', [{ key: t.key, account: 'root', code: 'differs' }], [own]], String(n)); r = await edge2(t, [M(OLD)]); assert.deepEqual([pwOf(theirs), r.unsaved.map((u) => u.code), r.was], ['Person#23', ['differs'], []], '몇 번을 눌러도 덮지 않고 말한다');
  }
});

test('U6 옛 엣지(못 적은 서버를 꼽지 못함) — 회차 메모로 알린다 · 중앙 정제는 글자가 아닌 것 · 모르는 까닭 · 상한 밖을 버린다', async () => {
  const { sanitizeEdgeCredSync } = await import('../src/pwrotate/sanitize.js'); const t = target('x:old-1', 'old-1', '10.7.9.1', 'edge:eo'); box.set('10.7.9.1|root', OLD); const stop = edge('eo', (j) => (j.kind === 'precheck' ? [] : null));
  try { const op = await ready('U6 옛', [t]); const o = await go(op); assert.match(o.note, /‘eo’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해/); assert.match(o.note, /‘eo’ 저장 계정 — 갱신 0, 건너뜀 0, 실패 1/); assert.equal(await left(op), 0); } finally { stop(); }
  const s = (unsaved) => sanitizeEdgeCredSync({ updated: 0, skipped: 0, failed: 1, reasons: {}, unsaved }).unsaved; assert.deepEqual(s([{ key: 'a', account: 'root', code: 'write-failed', value: 'V#1' }, 3, null, 'b', { key: 'c' }, { key: 'd', account: 'x', code: 'V#2 원문' }, { key: 5, account: 'x' }]), [{ key: 'a', account: 'root', code: 'write-failed' }, { key: 'd', account: 'x', code: 'internal' }]);
  assert.equal(s(Array.from({ length: 300 }, (_, i) => ({ key: `k${i}`, account: 'root', code: 'internal' }))).length, 200); assert.ok(St.LIMITS.batchSize[1] * 8 <= 200, '한 묶음(서버 × 계정 8개)이 상한을 넘으면 잘린 서버를 ‘저장됨’ 으로 읽는다'); assert.equal(sanitizeEdgeCredSync({ updated: 1, skipped: 0, failed: 0, reasons: {} }).unsaved, undefined, '모르는 옛 엣지');
  const w = (was) => sanitizeEdgeCredSync({ updated: 1, skipped: 0, failed: 0, reasons: {}, was }).was; const fp = L.edgeMark('k', 'V'); assert.deepEqual(w([{ key: 'a', account: 'root', at: fp, value: 'V#1' }, { key: 'b', account: 'root', at: 'V#2 원문' }, { key: 'c', account: 'root' }, { key: 5, account: 'x', at: fp }, null]), [{ key: 'a', account: 'root', at: fp }], '지문 모양만'); for (const x of [undefined, 'abc', { 0: 1 }, 7, []]) assert.equal(w(x), undefined);
});

test('U9 등록부 파일을 바꿀 수 없으면(EPERM · 읽기 전용) — 화면의 판정과 일괄 변경의 문턱이 같은 답을 한다 · 화면 판정은 잠깐 기억하고, 문턱은 언제나 실제로 써 본다', async () => {
  const t = light(add(62)); const { fileWriteProblem } = await import('../src/util/atomicWrite.js'); const op0 = fs.openSync; const KV = await import('../src/keyvault/index.js'); assert.equal(KV.buildKeyVaultView().bm.writeIssue, null, '전제'); assert.equal(fileWriteProblem(REG, 10), null);
  let bad = 'EPERM'; fs.openSync = (p, f, ...r) => { if (p === REG && f === 'r+') throw Object.assign(new Error(bad), { code: bad }); return op0(p, f, ...r); };
  try { for (bad of ['EPERM', 'EROFS']) { const r = await C.storeRefusal([t], { accountsOf: () => ['root'] }); assert.equal(r?.code, 'registry-write-failed', bad); assert.match(r.reason, new RegExp(bad)); assert.equal(BM.bmVaultWriteRefusal().code, 'registry-write-failed'); }
    bad = 'EACCES'; assert.equal(await C.storeRefusal([t], { accountsOf: () => ['root'] }), null, '소유자가 아니어도 옆에 쓰고 이름을 바꿀 수 있다 — 폴더 쓰기로 판정한다'); } finally { fs.openSync = op0; }
});

test('U6 엣지 작업자 — 중앙이 준 지문과 열쇠를 실제로 넘긴다 · 지문이 없는 묶음(변경 · 첫 검증 · 옛 중앙)은 예전처럼 전부 저장하되 도는 사이 바뀐 값은 덮지 않는다', async () => {
  const W = await import('../src/agent/pwrotateWorker.js'); const a = add(40); const b = add(41); const c = add(42); const tg = [a, b, c].map((t) => ({ key: `bm:c-${t.name}`, host: t.ip, port: 22, channel: 'ssh', family: 'linux' })); const NEW2 = 'Edge#New2'; const markKey = 'mark-key-2'; save(c, { password: 'Person#5' });
  const job = (over) => ({ kind: 'verify', ttlMs: 60_000, args: { credSync: true, targets: tg }, secretArgs: { ...(over ? { markKey } : {}), targets: Object.fromEntries(tg.map((t) => [t.key, { verify: [{ account: 'root', value: NEW2 }], ...(over ? { over: { root: [L.edgeMark(markKey, OLD)] } } : {}) }])) } }); const ok = (list) => list.map((t) => ({ key: t.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }));
  let r = await W.runPwRotateJob(job(true), { _runBatch: async () => { save(b, { password: 'Person#4' }); return ok(tg); } }); assert.deepEqual([pwOf(a), pwOf(b), pwOf(c)], [NEW2, 'Person#4', 'Person#5']); assert.deepEqual([r.credsync.updated, r.credsync.unsaved], [1, [tg[1], tg[2]].map((t) => ({ key: t.key, account: 'root', code: 'differs' }))]);
  r = await W.runPwRotateJob(job(false), { _runBatch: async () => { save(b, { password: 'Person#6' }); return ok([tg[1], tg[2]]); } }); assert.deepEqual([pwOf(b), pwOf(c)], ['Person#6', NEW2]); assert.deepEqual([r.credsync.updated, r.credsync.reasons], [1, { 'changed-meanwhile': 1 }]);
});

/* ── 아홉 번째 반증 11건 가운데 일괄 변경 7건(W1~W7) · 변이 검증에서 살아남은 갈래(M 번호) ── */
const fpOf = (v) => L.fingerprint(v); const patch = (obj, name, fn, run) => { const was = obj[name]; obj[name] = fn(was); return Promise.resolve().then(run).finally(() => { obj[name] = was; }); };
const failed = async (name, t, ...a) => { const op = await ready(name, [].concat(t), ...a); const undo = regFull(); try { await go(op); } finally { undo(); } return op; };   // 바뀌었지만 포탈에 저장하지 못한 회차

test('W1 저장까지 끝난 서버의 포탈 값이 바꾸기 전으로 돌아갔다 — ‘저장하지 못함’ 이 아니라 따로 말하고, 재검증이 통하면 다시 저장한다 · 장비도 되돌렸으면 거부 한 번으로 끝나고 어디에도 남지 않는다', async () => {
  const [t, t2] = [add(30), add(31)]; const op = await ready('W1', [t, t2]); await go(op); await quiet(() => R.closeOp(op.id)); assert.deepEqual([pwOf(t), kept(op, t)], [NEW, true], '전제'); save(t, { password: OLD }); save(t2, { password: OLD }); box.set('10.6.0.31|root', OLD);
  let u = await see(op); assert.deepEqual([u.back, u.again, u.hand, u.left], [2, 0, 0, 0]); assert.match(u.text, /^포탈의 비밀번호가 바꾸기 전의 값으로 돌아간 서버 2대/); assert.match(await memo(op, t), /^포탈의 비밀번호가 바꾸기 전의 값으로 돌아감\(bmstor\)/); const n = sent.length;
  await re(op); assert.equal(pwOf(t), NEW, '장비는 그대로였다 — 바꾼 값을 다시 저장'); assert.equal(pwOf(t2), OLD, '장비도 되돌렸다'); assert.equal(row(op, t2).state, 'check'); assert.match(await memo(op, t2), /거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다/); assert.doesNotMatch(await memo(op, t2), /재검증 거부\(/, '같은 거부를 두 번 말하지 않는다');
  assert.deepEqual(sent.slice(n).filter((x) => x.endsWith('false')), ['10.6.0.31|root|false']); u = await see(op); assert.deepEqual([u.back, u.left, u.text], [0, 0, '']); assert.equal(kept(op, t), true);
  // 저장돼 있던 서버가 거부된 것은 포탈의 값 탓이 아니다 — 포탈에 바꾼 값이 없었다고 말하지 않는다
  box.set('10.6.0.30|root', 'Else#30'); await re(op); assert.equal(row(op, t).state, 'check', '전제'); assert.equal(pwOf(t), NEW); assert.doesNotMatch(await memo(op, t), /저장돼 있지 않았습니다/); assert.doesNotMatch(await memo(op, t), /재검증 거부\(/, '상태와 그 사유가 이미 말한다');
  // 다른 계정이 거부돼 ‘변경됨’ 이 아닌 서버도 같다
  const t3 = add(32, { username: 'svcmon' }); box.set('10.6.0.32|svcmon', OLD); hooks.change = (x, p) => (p.account === 'root' ? { ok: false, code: 'policy' } : null); let op3; try { op3 = await ready('W1b', [t3], { linuxLogin: ['root'], root: true, extra: ['svcmon'] }); await go(op3); } finally { hooks.change = null; } assert.equal(pwOf(t3), NEW, '전제'); assert.notEqual(row(op3, t3).state, 'changed', '전제');
  save(t3, { password: OLD }); assert.equal((await see(op3)).back, 1); await re(op3); assert.equal(pwOf(t3), NEW);
});

test('W7 다른 회차의 표지는 이 회차의 것이 아니다(이전 판이 다시 바꾼 서버) — 사람이 고친 값을 ‘직접 확인’ 으로 세지 않는다 · 표지를 바꾸는 것은 읽은 그대로일 때만', async () => {
  const t = add(33); const op = await ready('W7', [t]); await go(op); const other = L.seenMark('op-other', await fpOf(OLD)); db.run('UPDATE ledger SET seen = ? WHERE key = ?', other, t.key); save(t, { password: 'Person#7' }); box.set('10.6.0.33|root', 'Person#7'); assert.deepEqual([(await see(op)).left, (await see(op)).hand], [0, 0]);
  await L.markStored(op.id, [{ key: t.key, account: 'root', mark: L.seenMark(op.id, 'x') }]); assert.equal(seenOf(t), other, '그 사이 다른 회차가 확정했으면 지우지 않는다'); await L.markStored(op.id, [{ key: t.key, account: 'root', mark: other }]); assert.equal(kept(op, t), true); await L.markStored(op.id, []);
  assert.deepEqual([null, '', '=', '=a,?', 'a,?'].map(L.seenStored), [false, true, true, true, false]); assert.deepEqual([L.seenFor(null, 'op-1'), L.seenFor('op-1|', 'op-1'), L.seenFor('op-1|a,?', 'op-1'), L.seenFor('op-12|a', 'op-1'), L.seenFor('a', 'op-1')], [null, '', 'a,?', null, null]);
  // 칸이 없던 판에서 올라온 회차 — 지금 적혀 있는 것을 확인하면 그때부터 안다
  const t2 = add(34); const op2 = await ready('W7b', [t2]); await go(op2); db.run('UPDATE ledger SET seen = NULL WHERE key = ?', t2.key); save(t2, { password: OLD }); assert.equal((await see(op2)).again, 1, '모르면 저장하지 못한 것으로 본다'); await re(op2); assert.equal(pwOf(t2), NEW); assert.equal(kept(op2, t2), true); save(t2, { password: OLD }); assert.deepEqual([(await see(op2)).back, (await see(op2)).again], [1, 0]);
});

const AG = await import('../src/central/agentGpuGuestConfig.js'); const G = await import('../src/gpu/settings.js'); const CF = path.join(tmp, 'central-agent-gpu-guest.json'); const GF = path.join(tmp, 'gpu-guest.json');
const copyPw = (r) => { const c = AG.getAssignedGpuGuest('e9'); return c ? G.resolveVmCreds(c, r.vcenterId, r.key.slice(3), false)?.password : null; }; const ro = (file, fn) => patch(fs, 'openSync', (o) => (p, f, ...r) => { if (p === file && f === 'r+') throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); return o(p, f, ...r); }, fn);
const vmRow = (n, over = {}) => ({ ...guestRow(n), vcenterId: 'vcE', corp: 'vcE', corpName: 'vcE', ...over });
test('W3 · W6 게스트 계정이 엣지 배포 사본에만 있는 VM — 그 파일을 못 읽거나 못 쓰면 시작하지 않는다 · 도는 중에 못 읽게 되면 그 묶음에서 멈춘다 · 이 포탈의 설정에 계정이 있는 VM 은 세지 않는다', async () => {
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vc1: { username: 'root', password: OLD, vms: {} } } }); AG.setAssignedGpuGuest('e9', { enabled: true, vcenters: { vcE: { username: 'root', password: OLD } } }); const good = fs.readFileSync(CF); const broken = async (fn) => quiet(async () => { fs.writeFileSync(CF, '{ "e9": '); AG._reloadGpuGuestConfigForTest(); try { return await fn(); } finally { fs.writeFileSync(CF, good); AG._reloadGpuGuestConfigForTest(); } });
  const rows = [60, 61, 62].map((n) => vmRow(n)); const op = await ready('W3', rows); const no = (e) => e.code === 'PW_STORE' && /^엣지로 보내는 설정에 계정이 있을 수 있는 VM 3대의 바꾼 비밀번호를 포탈에 저장할 수 없어/.test(e.message); const start = () => R.startWave(op.id, { by: 'alice', ackAttention: true }); const n = sent.length;
  await broken(() => assert.rejects(start(), no)); await ro(CF, () => quiet(() => assert.rejects(start(), no))); assert.equal(sent.length, n, '로그인도 하지 않는다');
  // 이 포탈의 설정에 계정이 있는 VM(다른 vCenter) — 사본을 못 읽어도 시작하고, 저장된 것을 저장하지 못했다고 하지 않되 사본은 모른다고 말한다. 엣지가 담당하면 사본에도 있을 수 있다
  const mine = guestRow(63); const op2 = await ready('W6', [mine]); await broken(async () => { await go(op2); { const u = await see(op2); assert.deepEqual([row(op2, mine).state, u.unread, u.left], ['changed', 1, 0]); assert.match(await memo(op2, mine), /저장된 비밀번호를 읽지 못함\(gpu-guest-edge\)/); } const at = { ...U.lightRow({ key: mine.key, ref: JSON.stringify({ vcenterId: 'vc1', family: 'linux', host: mine.ip }), channel: 'guest', exec: 'edge:e9' }) }; assert.equal(at.exec, 'edge:e9'); assert.equal((await C.storeRefusal([at])).n, 1); assert.equal(await C.storeRefusal([{ ...at, exec: 'local' }]), null); });
  // 도는 중에 못 읽게 됨 — 묶음 하나에서 멈추고, 되돌린 뒤 재검증이 저장한다
  set({ batchSize: 1 }); hooks.change = () => { fs.writeFileSync(CF, '{ "e9": '); AG._reloadGpuGuestConfigForTest(); return null; }; let o; const op4 = await ready('W3 도는 중', [64, 65].map((x) => vmRow(x))); try { o = await go(op4); } finally { hooks.change = null; set(); }
  assert.equal([64, 65].filter((x) => box.get(`10.8.0.${x}|root`) === NEW).length, 1, '한 대에서 멈췄다'); assert.match(o.note, /포탈에 저장할 수 없어 멈췄습니다/); let u = await see(op4); assert.deepEqual([u.unread, u.again, u.left], [1, 0, 0], '항목이 있는지도 모른다 — 못 읽음으로만 센다');
  fs.writeFileSync(CF, good); AG._reloadGpuGuestConfigForTest(); u = await see(op4); assert.equal(u.again, 1); await re(op4); assert.equal(await left(op4), 0); assert.equal(copyPw(vmRow(64)) === NEW || copyPw(vmRow(65)) === NEW, true);
});

test('W3 엣지 배포 사본에 쓰지 못했으면 메모리에도 남기지 않는다 — 저장된 것으로 읽혀 ‘저장하지 못한 서버’ 에서 빠졌다', async () => {
  const r = vmRow(66); const was = copyPw(r); const undo = regFull(CF); try { assert.throws(() => AG.setAssignedGpuGuest('e9', { vcenters: { vcE: { username: 'root', password: 'X#1' } } }), /ENOSPC/); assert.throws(() => AG.setAssignedGpuGuest('e10', { enabled: true }), /ENOSPC/); } finally { undo(); } assert.equal(copyPw(r), was); assert.equal(AG.getAssignedGpuGuest('e10'), null); assert.deepEqual(AG.listAssignedGpuGuestAgents().map((x) => x.agent), ['e9'], '없던 엣지가 빈 채로 목록에 남지 않는다');
  const op = await ready('W3 쓰기 실패', [r]); const undo2 = regFull(CF); try { await go(op); assert.equal((await see(op)).again, 1); } finally { undo2(); } await re(op); assert.equal(copyPw(r), NEW); assert.equal(await left(op), 0);
});

test('M 게스트 설정을 못 읽는 동안의 저장은 실패로 답한다 — ‘저장한 곳이 없다’ 로 지나가면 바꾼 비밀번호를 적지 못한 것을 아무도 모른다', async () => {
  const r = guestRow(67); const st = fs.statSync(GF); fs.utimesSync(GF, st.atime, new Date(st.mtimeMs - 5000));   // 앞서 읽은 답을 잊게 한다(파일 표지가 바뀜)
  const s = await quiet(() => patch(fs, 'readFileSync', (o) => (p, ...a) => { if (p === GF) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return o(p, ...a); }, () => C.syncStored({ key: r.key, vcenterId: r.vcenterId, host: r.ip, channel: 'guest', family: 'linux' }, 'root', NEW)));
  // 엣지가 자기 값과 견줄 때도 — 못 읽은 것은 ‘바꾼 값과 다름’ 이 아니다(견줄 값이 없다). 읽히면 다르다고 알린다
  const x = { key: r.key, vcenterId: r.vcenterId, host: r.ip, channel: 'guest', family: 'linux' }; const tell = () => C.syncEdgeStored({ mode: 'verify', targets: [x], results: [{ key: x.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [x.key]: { verify: [{ account: 'root', value: 'Edge#New7' }], over: {} } }, enabled: true }).then((q) => q.unsaved.map((u) => u.code));
  const blind = await quiet(() => patch(fs, 'readFileSync', (o) => (p, ...a) => { if (p === GF) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return o(p, ...a); }, tell));
  fs.utimesSync(GF, st.atime, st.mtime); assert.deepEqual([s.updated, s.failed.map((x) => [x.where, x.code])], [[], [['gpu-guest', 'registry-unreadable']]], JSON.stringify(s));
  assert.deepEqual([blind, await tell()], [['unreadable'], ['differs']]);
});

test('W4 VM 회차는 대수만큼 게스트 설정 파일을 다시 읽지 않는다 — 한 실행이 저장처 사본을 나눠 쓴다(짧은 시한)', async () => {
  const reads = async (fn) => { let n = 0; await patch(fs, 'readFileSync', (o) => (p, ...a) => { if (p === GF) n += 1; return o(p, ...a); }, fn); return n; };
  const few = await ready('W4 적게', [70, 71].map(guestRow)); const many = await ready('W4 많이', Array.from({ length: 5 }, (_, i) => guestRow(72 + i))); const a = await reads(() => go(few)); const b = await reads(() => go(many)); assert.ok(b <= a + 1, `변경 — 2대 ${a}번 · 5대 ${b}번`);
  const c = await reads(() => re(few)); const d = await reads(() => re(many)); assert.ok(d <= c + 1, `재검증 — 2대 ${c}번 · 5대 ${d}번`); assert.equal(await left(many), 0);
  const v = U.sharedView(); assert.equal(v(), v(), '짧게 나눠 쓴다'); const now = Date.now; const one = v(); Date.now = () => now() + 60_000; try { assert.notEqual(v(), one, '오래 쓰지는 않는다'); } finally { Date.now = now; }
});

test('W5 같은 서버를 여러 회차가 다뤘어도 이미 거부된 값은 주기 재검증이 다시 보내지 않는다(보내지 않은 회차의 상태는 그대로 두고 메모로 말한다) · 사람이 누른 재검증은 보내고, 통하면 저장까지 한다', async () => {
  const t = add(35); const N2 = 'Qq7#Second-Value-2026b'; const N3 = 'Ww8#Third-Value-2026c'; const ops = [await ready('W5 하나', [t])]; await go(ops[0]); await quiet(() => R.closeOp(ops[0].id)); ops.push(await ready('W5 둘', [t], undefined, { from: NEW, to: N2 })); await go(ops[1]); await quiet(() => R.closeOp(ops[1].id)); ops.push(await ready('W5 셋', [t], undefined, { from: N2, to: N3 })); await go(ops[2]); await quiet(() => R.closeOp(ops[2].id)); assert.equal(box.get('10.6.0.35|root'), N3, '전제'); box.set('10.6.0.35|root', 'Elsewhere#2'); const rej = () => sent.filter((x) => x === '10.6.0.35|root|false').length; const n = rej();
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifiedAt', 1)"); for (const o of ops) db.run("UPDATE ops SET cfg = json_remove(json_set(cfg, '$.reverifyAt', ?), '$.reverifiedAt') WHERE id = ?", Date.now() - 1000, o.id);
  for (let i = 0; i < 6; i += 1) { await quiet(() => R.tick()); for (let w = 0; w < 100 && ops.some((o) => R.isRunning(o.id)); w += 1) await new Promise((r) => setTimeout(r, 10)); }
  assert.equal(rej() - n, 1, '회차 셋이 한 번만'); const st = ops.map((o) => row(o, t).state); assert.deepEqual([...st].sort(), ['changed', 'changed', 'check'], '보낸 회차만 확인 필요'); assert.deepEqual(ops.map((o) => /^재검증 안 함\(root\) — 앞서 거부됐거나 확인되지 않은 값이라/.test(row(o, t).detail)), st.map((x) => x === 'changed'));
  // 보내지 않은 회차에서 사람이 누르면 보낸다 — 그 사이 장비의 값이 돌아왔으면 통과로 끝난다(예전에는 ‘확인 필요’ 가 되어 누를 단추가 없었다)
  box.set('10.6.0.35|root', N3); const m = rej(); const o2 = ops.find((o) => row(o, t).state === 'changed'); await re(o2); assert.deepEqual([rej() - m, row(o2, t).state, await L.isStale(t.key, 'root')], [0, 'changed', false]); assert.match(row(o2, t).detail, /재검증 통과/); assert.doesNotMatch(row(o2, t).detail, /재검증 안 함/);
  // 사람이 누르면 보낸다 — 장비의 값을 되돌려 통하면 표지가 풀리고, 저장하지 못한 채였으면 저장한다(M18)
  const t2 = add(37); const op = await failed('W5 사람', t2); await L.markStale(op.id, t2.key, 'root'); assert.equal((await see(op)).left, 0, '거부된 값이라고 적힌 동안은 세지 않는다'); await re(op); assert.equal(pwOf(t2), NEW); assert.equal(await L.isStale(t2.key, 'root'), false); assert.equal(await left(op), 0);
});

test('M 저장 자리의 판정 — 비운 칸(확인한 뒤) · 이전 값을 모르는 확정 · 원장 값을 못 여는 서버 · 두 회차가 모두 저장하지 못한 서버', async () => {
  // 저장을 확인한 뒤 비밀번호 칸을 비웠다 — ‘못 읽음’ 이 아니다
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcB: { username: 'root', password: OLD, vms: {} } } }); const r = { ...guestRow(80), vcenterId: 'vcB', corp: 'vcB', corpName: 'vcB' }; const op = await ready('M2', [r]); await go(op); assert.equal(kept(op, r), true, '전제'); const gs = JSON.parse(fs.readFileSync(GF, 'utf8')); gs.vcenters.vcB = { username: 'root', password: '', vms: {} }; fs.writeFileSync(GF, JSON.stringify(gs)); assert.deepEqual([(await see(op)).unread, (await see(op)).text], [0, '']);
  // 변경 결과를 모른 채 검증으로 확정(이전 값이 원장에 없음) + 그때 저장소를 못 읽음 → 사전 점검에서 통한 값으로 가린다
  const t = add(38); const op2 = await ready('M3', [t]); hooks.change = (x, p) => { box.set(k(x.host, p.account), p.newValue); hooks.beforeLogin = () => { throw new Error('ECONNRESET'); }; return { ok: false, unknown: true }; }; try { await go(op2); } finally { hooks.change = null; hooks.beforeLogin = null; } assert.match(row(op2, t).state, /^(sent|verify-pending)$/, '전제 — 결과를 모른다'); const fix = await vaultBroken(); try { await quiet(async () => (await R.startVerify(op2.id)).done.catch(() => {})); } finally { await quiet(async () => fix()); } assert.equal(seenOf(t), `${op2.id}|?`, '전제'); db.run('UPDATE ledger SET prev = NULL WHERE key = ?', t.key); assert.equal(pwOf(t), OLD); assert.deepEqual([(await see(op2)).again, (await see(op2)).hand], [1, 0]); await re(op2); assert.equal(pwOf(t), NEW);
  // 원장 값을 못 연다(암호화 키가 바뀜) — 재검증도 저장할 수 없으니 ‘다시 저장된다’ 고 하지 않는다
  const t2 = add(39); const op3 = await failed('M10', t2); const cur = db.get('SELECT cur FROM ledger WHERE key = ?', t2.key).cur; db.run("UPDATE ledger SET cur = 'enc:v1:AAAA' WHERE key = ?", t2.key); await quiet(async () => assert.deepEqual([(await see(op3)).again, (await see(op3)).hand], [0, 1])); db.run('UPDATE ledger SET cur = ? WHERE key = ?', cur, t2.key);
  // 두 회차가 모두 저장하지 못했다 — 뒤 회차의 일이다
  const t4 = add(43); const a = await failed('M11 앞', t4); await quiet(() => R.closeOp(a.id)); const b = await failed('M11 뒤', t4, undefined, { from: NEW, to: 'Qq7#Second-Value-2026b' }); assert.deepEqual([await left(a), await left(b)], [0, 1]);
  const t5 = add(49); const a2 = await ready('M11 저장함', [t5]); await go(a2); await quiet(() => R.closeOp(a2.id)); const b2 = await failed('M11 저장 못 함', t5, undefined, { from: NEW, to: 'Qq7#Second-Value-2026b' }); assert.equal(pwOf(t5), NEW, '전제 — 포탈의 값이 뒤 회차의 이전 값이다'); assert.deepEqual([await left(a2), await left(b2)], [0, 1]);
});

test('M 저장 직전에 다시 본다 — 저장처 사본이 오래됐어도 그 사이 사람이 넣은 값은 덮지 않고, 저장한 것으로 적지도 않는다(베어메탈 · iDRAC · VM · 엣지 배포 사본)', async () => {
  const t = add(44); const op = await failed('M20', t); save(t, { password: 'Person#8' }); const o = await O.opRow(op.id); const tr = db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key); assert.deepEqual([...await U.saveAgain(o, [{ t: tr, ok: new Set(['root']) }], async () => [{ where: 'bmstor', account: 'root', state: 'value', value: OLD }])], []); assert.equal(pwOf(t), 'Person#8'); assert.equal(kept(op, t), false); assert.equal((await see(op)).hand, 1);
  const only = (rowOf, at) => C.syncStored(rowOf, 'root', 'New#9', { over: new Set([at]) }).then((s) => [s.updated.length, s.skipped.map((x) => x.code).join()]); assert.deepEqual(await only(light(t), OLD), [0, 'changed-meanwhile']); assert.deepEqual(await only(light(t), 'Person#8'), [1, '']); assert.equal(pwOf(t), 'New#9');
  I.addServer({ id: 'm34', name: 'm34', host: 'https://10.8.9.1', username: 'root', password: 'iP#1' }); const ir = { key: 'idrac:m34', host: 'https://10.8.9.1', family: 'device' }; assert.deepEqual(await only(ir, OLD), [0, 'changed-meanwhile']); assert.deepEqual(await only(ir, 'iP#1'), [1, '']);
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcL: { username: 'root', password: 'gP#1', vms: {} } } }); AG.setAssignedGpuGuest('e9', { enabled: true, vcenters: { vcC: { username: 'root', password: 'cP#1' } } }); const vm = (vc, id) => ({ key: `vm:${id}`, vcenterId: vc, family: 'linux', channel: 'guest', host: '10.8.0.99' });
  assert.deepEqual(await only(vm('vcL', 'vm-m35'), OLD), [0, 'changed-meanwhile']); assert.deepEqual(await only(vm('vcC', 'vm-m36'), OLD), [0, 'changed-meanwhile']); assert.deepEqual(await only(vm('vcL', 'vm-m35'), 'gP#1'), [1, '']); assert.deepEqual(await only(vm('vcC', 'vm-m36'), 'cP#1'), [1, '']); C.flushGuestCopies();
});

test('M 게스트 설정은 줄에 넣은 것만으로 저장된 것이 아니다 — 줄에만 있는 값은 확정하지 않는다 · 포탈에 맞지 않는 옛 값이 있던 VM 도 못 적었으면 센다', async () => {
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcQ: { username: 'root', password: OLD, vms: {} } } }); const at = (n) => ({ ...guestRow(n), vcenterId: 'vcQ', corp: 'vcQ', corpName: 'vcQ' }); const r = at(81); const op = await ready('M14', [r]); await go(op); const o = await O.opRow(op.id); const mark = L.seenMark(op.id, 'fp'); db.run('UPDATE ledger SET seen = ? WHERE key = ?', mark, r.key);
  const gs = G.loadGpuGuestSettings(); G.saveGpuGuestSettings({ vcenters: { vcQ: { ...gs.vcenters.vcQ, vms: { 'vm-81': { username: 'root', password: 'Wrong#1' } } } } }); await C.syncStored({ key: r.key, vcenterId: 'vcQ', family: 'linux', channel: 'guest', host: r.ip }, 'root', NEW, { opId: op.id });
  assert.equal((await U.unsavedOf(o, { settle: true })).size, 0, '곧 적힌다'); assert.equal(seenOf(r), mark, '줄에만 있다'); C.flushGuestCopies(); await U.unsavedOf(o, { settle: true }); assert.equal(kept(op, r), true, '파일에 적혔다');
  G.saveGpuGuestSettings({ vcenters: { vcQ: { username: 'root', password: 'Wrong#2', vms: {} } } }); const r2 = at(82); const op2 = await ready('M46', [r2]); const undo = regFull(GF); try { await go(op2); } finally { undo(); } assert.equal(seenOf(r2), L.seenMark(op2.id, await fpOf('Wrong#2'))); C._resetGuestCopyQueueForTest(); assert.equal((await see(op2)).again, 1); await re(op2); assert.equal(await left(op2), 0);
});

test('M 법인 엣지의 회신 — 보내지 않은 계정의 성공 · 실패는 받지 않는다 · 엣지 쪽은 못 읽은 것을 ‘그 사이 바뀜’ 으로 지나가지 않고, 내부 오류와 VM 쓰기 실패도 서버를 꼽아 말한다', async () => {
  const t = target('x:m-1', 'm-1', '10.7.9.1', 'edge:em'); box.set('10.7.9.1|root', OLD); const stop = edge('em', () => []); try { const op = await ready('M21', [t]); await go(op); const at = () => db.get('SELECT edge_unsaved AS v FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key).v; db.run("UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?", '{"svc":"write-failed"}', op.id); const go1 = (results, un) => U.noteEdge(op.id, new Map([[t.key, new Set(['root'])]]), results, un);
    assert.equal(await go1([{ key: t.key, accounts: [{ account: 'svc', state: 'changed' }, { account: 'root', state: 'changed' }] }], []), 0); assert.equal(at(), '{"svc":"write-failed"}', '보내지 않은 계정의 성공'); assert.equal(await go1([{ key: t.key, accounts: [{ account: 'root', state: 'changed' }] }], [{ key: t.key, account: 'svc2', code: 'write-failed' }]), 0); assert.equal(at(), '{"svc":"write-failed"}', '보내지 않은 계정의 실패');
    // 다른 계정이 거부돼 ‘변경됨’ 이 아닌 서버도, 엣지가 못 적었으면 재검증이 다시 저장하게 한다(M58)
    db.run("UPDATE op_targets SET state = 'failed', edge_unsaved = ? WHERE op_id = ?", '{"root":"write-failed"}', op.id); assert.equal((await see(op)).edge, 1); await re(op); assert.equal(at(), ''); assert.equal(await left(op), 0); } finally { stop(); }
  const a = add(45); const e = { key: 'bm:c-45', host: a.ip, port: 22, channel: 'ssh', family: 'linux' }; const base2 = { mode: 'verify', targets: [e], results: [{ key: e.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [e.key]: { verify: [{ account: 'root', value: 'E#9' }] } }, enabled: true };
  const seen = await C.edgeStoredSeen([{ ...e, ...base2.secrets[e.key] }]); assert.equal(seen.size, 1, '전제'); const fix = await vaultBroken(); try { const r = await quiet(() => C.syncEdgeStored({ ...base2, seen })); assert.deepEqual([r.failed, r.reasons['changed-meanwhile'], r.unsaved.length], [1, undefined, 1]); } finally { await quiet(async () => fix()); }
  const r2 = await C.syncEdgeStored({ ...base2, _sync: async () => { throw new Error('x'); } }); assert.deepEqual(r2.unsaved, [{ key: e.key, account: 'root', code: 'internal' }]); const r4 = await C.syncEdgeStored({ ...base2, markKey: 'mk', _sync: async () => ({ updated: [], failed: [], skipped: [{ where: 'bmstor', code: 'address-changed' }] }) }); assert.deepEqual([r4.was, r4.skipped], [[], 1], '저장하지 않은 서버의 값은 밀어낸 것이 아니다');
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcEE: { username: 'root', password: OLD, vms: {} } } }); const v = { key: 'vm:vm-e41', vcenterId: 'vcEE', family: 'linux', channel: 'guest', host: '10.8.0.98' }; const undo = regFull(GF); try { const r3 = await quiet(() => C.syncEdgeStored({ mode: 'verify', targets: [v], results: [{ key: v.key, state: 'changed', accounts: [{ account: 'root', state: 'changed' }] }], secrets: { [v.key]: { verify: [{ account: 'root', value: 'E#8' }] } }, enabled: true, markKey: 'mk' })); assert.deepEqual([r3.updated, r3.unsaved], [0, [{ key: v.key, account: 'root', code: 'write-failed', at: L.edgeMark('mk', OLD) }]], '모아 쓰다 실패한 VM 도 그때 있던 값의 지문을 싣는다'); } finally { undo(); }
});

test('M 재검증은 필요한 계정에만 들어가 본다 — ‘변경됨’ 이 아닌 서버는 저장하지 못한 계정만 · 이름만 남은 서버는 이 회차가 확정한 계정만', async () => {
  const t = add(46, { username: 'svcmon' }); for (const a of ['svcmon', 'app']) box.set(`10.6.0.46|${a}`, OLD); hooks.change = (x, p) => (p.account === 'root' ? { ok: false, code: 'policy' } : null); let op; try { op = await failed('M47', t, { linuxLogin: ['root'], root: true, extra: ['svcmon', 'app'] }); } finally { hooks.change = null; } assert.notEqual(row(op, t).state, 'changed', '전제'); assert.equal(box.get('10.6.0.46|app'), NEW, '전제'); assert.equal(await left(op), 1);
  const spy = async (o) => { const asked = []; const n = sent.length; hooks.beforeLogin = async (h, a) => { asked.push(a); }; hooks.su = (a) => asked.push(a); try { await re(o); } finally { hooks.beforeLogin = null; hooks.su = null; } return [...new Set([...asked, ...sent.slice(n).map((x) => x.split('|')[1])])]; };
  const who = await spy(op); assert.equal(pwOf(t), NEW); assert.ok(!who.includes('app'), `저장할 것이 없는 계정에 로그인했다(${who})`);
  const t2 = add(47); box.set('10.6.0.47|app', OLD); const op2 = await ready('M48', [t2]); await go(op2); db.run("INSERT INTO ledger (key, account, cur, phase, updated_at) SELECT key, 'app', cur, phase, updated_at FROM ledger WHERE key = ?", t2.key); db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ?', JSON.stringify([{ account: 'root' }, { account: 'app' }]), op2.id); const who2 = await spy(op2); assert.deepEqual(who2, ['root']);
});

test('M 확인하지 못한 것은 0 이 아니다 — 견주다 실패하면 화면이 그렇게 말하고, 다음 조회는 다시 견준다 · 주소가 바뀐 서버는 시작을 막지 않는다', async () => {
  const t = add(48); const op = await failed('M65', t); await patch(db, 'all', (o) => (sql, ...a) => { if (/ledger_stale st/.test(sql)) throw new Error('SQLITE_BUSY'); return o.call(db, sql, ...a); }, () => quiet(async () => { const u = await see(op); assert.equal(u.left, null); assert.match(u.text, /확인하지 못했습니다/); })); assert.equal(await left(op), 1);
  let n = 0; const bad = { id: 'op-bad', get cfg() { n += 1; throw new Error('x'); } }; for (let i = 0; i < 2; i += 1) await assert.rejects(U.unsavedView(bad)); assert.equal(n, 2);
  await ro(REG, async () => { assert.equal((await C.storeRefusal([light(t)]))?.n, 1, '전제'); assert.equal(await C.storeRefusal([{ ...light(t), host: '10.6.0.222' }]), null); });
});

/* ── 열 번째 반증(X = 일괄 변경 6건 · Y = 저장소 7건 — 키가 바뀐 경우는 keyvaultJudge) ── */

/** 주기 재검증을 한 번 돌린다(재검증할 시각이 된 것으로 하고 끝날 때까지 기다린다). */
const auto = async (...ops) => { db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifiedAt', 1)"); for (const o of ops) { soon(o); await quiet(() => R.tick()); const ran = async () => (await O.opRow(o.id)).cfg.reverifyTries > 0; for (let w = 0; w < 300 && (R.isRunning(o.id) || !await ran()); w += 1) await new Promise((r) => setTimeout(r, 10)); assert.ok(await ran(), '전제 — 주기 재검증이 돌았다'); } };   // 결론이 없는 서버가 남으면 끝(reverifiedAt)이 아니라 다음 예약이 잡힌다
const hits = (h, a, ok = false) => sent.filter((x) => x === `${h}|${a}|${ok}`).length; const holds = (t) => db.all('SELECT account FROM reverify_sent WHERE key = ? ORDER BY account', t.key).map((r) => r.account);
const V = (i) => `Zx9#Gen-${i}-2026abc`;
/** Windows VM 의 게스트 통로 흉내 — 로그인 계정이 아닌 계정은 게스트 작업으로 확인하고, 틀리면 거부가 아니라 ‘모름’ 이다(chGuest.js 와 같다). */
const winChan = () => ({ async open(t, a, pw) { return !(await login(t, a, pw)) ? { login: 'reject' } : { login: 'ok', session: { persistent: false, family: 'windows', async probe(ac) { return { isAdmin: true, isDc: false, builtinAdmin: 'Administrator', domain: '', accounts: Object.fromEntries(ac.map((x) => [x, 'local'])) }; }, async change(p) { box.set(k(t.host, p.account), p.newValue); return { ok: true }; }, rekey() {}, async close() {} } }; }, async validate(t, a, pw) { return (await login(t, a, pw)) ? 'ok' : 'unknown'; } });
const winRow = (n) => { for (const a of ['Administrator', 'svcmon']) box.set(`10.8.0.${n}|${a}`, OLD); return { ...guestRow(n), kind: 'vm-windows', family: 'windows', ad: 'no' }; };

test('X1 거부를 가르지 못하는 통로의 거부(‘모름’)도 주기 재검증이 되풀이하지 않는다 — 같은 서버를 다룬 회차 수만큼 자동으로 나가 계정을 잠갔다 · 통과한 값은 다시 확인한다', async () => {
  X._setChannelsForTest(() => ({ guest: winChan() })); try {
  const t = winRow(90); const ops = []; const acc = { winLogin: ['Administrator'], extra: ['svcmon'] };
  for (const i of [1, 2, 3]) { const op = await ready(`X1 ${i}`, [t], acc, { from: i === 1 ? OLD : V(i - 1), to: V(i) }); await go(op); await quiet(() => R.closeOp(op.id)); ops.push(op); } assert.equal(box.get('10.8.0.90|svcmon'), V(3), '전제'); box.set('10.8.0.90|svcmon', 'Hand#1'); const b = hits('10.8.0.90', 'svcmon'); const okAdmin = hits('10.8.0.90', 'Administrator', true);
  await auto(...ops); await auto(...ops); assert.equal(hits('10.8.0.90', 'svcmon') - b, 1, '자동으로는 한 번만'); assert.ok(hits('10.8.0.90', 'Administrator', true) - okAdmin >= 6, '통하는 Administrator 는 매번 확인한다'); assert.deepEqual(holds(t), ['svcmon']); assert.equal(await L.isStale(t.key, 'svcmon'), false, '거부라고 단정하지 않는다');
  assert.deepEqual(ops.map((o) => row(o, t).state), ['changed', 'changed', 'changed']); for (const o of ops) { const m = await memo(o, t); assert.match(m, /재검증 안 함\(svcmon\)/); assert.doesNotMatch(m, /재검증 통과/, '일부만 확인했으면 통과라고 하지 않는다'); }
  // 사람이 누르면 보낸다 — 되돌아온 값이면 통하고, 그 뒤 주기 재검증도 다시 확인한다
  box.set('10.8.0.90|svcmon', V(3)); await re(ops[2]); assert.deepEqual(holds(t), []); assert.match(await memo(ops[2], t), /재검증 통과/); assert.doesNotMatch(await memo(ops[2], t), /재검증 안 함/); const c = hits('10.8.0.90', 'svcmon', true); await auto(ops[0]); assert.equal(hits('10.8.0.90', 'svcmon', true) - c, 1); assert.match(await memo(ops[0], t), /재검증 통과/);
  } finally { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), idrac: chan(), redfish: chan() })); }
});

test('X1 보내기 전에 적는다 — 도는 중에 꺼지거나 엣지가 회신하지 않은 재검증도 되풀이하지 않는다 · 닿지 못했거나 보내지 않은 값은 남기지 않는다(다음 주기에 다시 확인한다)', async () => {
  const t = add(50); const op = await ready('X1 순서', [t]); await go(op); let during = null; hooks.beforeLogin = async () => { during = holds(t); }; try { await re(op); } finally { hooks.beforeLogin = null; } assert.deepEqual(during, ['root'], '로그인하는 동안 이미 적혀 있다'); assert.deepEqual(holds(t), [], '통과하면 지운다');
  for (const [code, told, left, why] of [['ECONNREFUSED', false, [], /비밀번호를 보내기 전에 멈췄습니다/], ['ETIMEDOUT', false, [], /비밀번호를 보내기 전에 멈췄습니다/], ['ETIMEDOUT', true, ['root'], /답을 받지 못했습니다\(시한 초과이거나 연결이 끊김, 주기 재검증은 이 값을 다시 보내지 않습니다\)/]]) { hooks.beforeLogin = async (h, a, say) => { if (told) say(); throw Object.assign(new Error(code), { code }); }; try { await auto(op); } finally { hooks.beforeLogin = null; } assert.deepEqual(holds(t), left, code); assert.match(await memo(op, t), why); assert.equal((await memo(op, t)).split(' · ').filter((x) => x.startsWith('재검증 ')).length, 1, '앞 재검증의 메모는 거둔다'); assert.equal(row(op, t).state, 'changed'); }
  // 응답이 없던 값(시한 초과)은 보냈는지 알 수 없다 — 자동으로는 보내지 않고, 사람이 누르면 보낸다
  const n = sent.length; await auto(op); assert.equal(sent.length, n); await re(op); assert.equal(sent.length, n + 1); assert.deepEqual(holds(t), []);
  // 붙었다가 끊긴 것도 같다(거부하면서 끊는 장비) — ‘보내지 않았습니다’ 라고 하지 않고, 주기로 되풀이하지 않는다
  hooks.beforeLogin = async (h, a, say) => { say(); throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }); }; try { await auto(op); } finally { hooks.beforeLogin = null; } assert.deepEqual(holds(t), ['root']); assert.match(await memo(op, t), /답을 받지 못했습니다/); const n2 = sent.length; await auto(op); assert.equal(sent.length, n2); await re(op); assert.deepEqual(holds(t), []);
  // 이미 남아 있던 줄은 ‘보내지 않음’ 으로 지우지 않는다
  await L.noteReverifySent(db, op.id, [{ key: t.key, account: 'root', fp: await fpOf(NEW) }]); const undo = await L.noteReverifySent(db, op.id, [{ key: t.key, account: 'root', fp: await fpOf(NEW) }, { key: t.key, account: 'svc', fp: 'f2' }]); undo([{ key: t.key, account: 'root', fp: await fpOf(NEW) }, { key: t.key, account: 'svc', fp: 'f2' }], { unsent: true }); assert.deepEqual(holds(t), ['root']);
  // 새 값이 확정되면 지난 줄은 없어진다 · 다른 로그인(사전 점검)이 통해도 풀린다
  await quiet(() => R.closeOp(op.id)); const op2 = await ready('X1 다음', [t], undefined, { from: NEW, to: V(9) }); assert.deepEqual(holds(t), [], '사전 점검에서 통했다'); await L.noteReverifySent(db, op.id, [{ key: t.key, account: 'root', fp: 'old' }]); await go(op2); assert.deepEqual(holds(t), []);
});

test('X1 법인 엣지 — 회신이 없으면 보낸 것으로 두고 메모로 말한다 · 엣지가 시작하지 않았다고 하면 남기지 않는다 · 보내지 않은 계정은 옛 엣지의 회신에서도 단정하지 않는다', async () => {
  const S = await import('../src/pwrotate/sanitize.js'); const t = target('x:x-1', 'x-1', '10.7.9.31', 'edge:ex'); box.set('10.7.9.31|root', OLD); const stop = edge('ex', () => []); let op; try { op = await ready('X1 엣지', [t]); await go(op); assert.equal(row(op, t).state, 'changed', '전제'); await re(op); assert.deepEqual(holds(t), []); assert.match(await memo(op, t), /재검증 통과/); } finally { stop(); }
  const answer = (res) => { const i = setInterval(() => { for (const j of E.takeEdgeJobs('ex', { startAck: true }) || []) { E.startEdgeJob(j.id, 'ex'); E.completeEdgeJob(j.id, 'ex', res); } }, 5); return () => clearInterval(i); };
  // 무엇을 보냈는지 알리지 않는 옛 엣지 — 닿지 못했다는 답은 보내지 않은 것이다(남기면 엣지 하나의 단절이 그 엣지의 서버 전부를 재검증에서 뺀다)
  const s1 = answer({ ok: true, results: [{ key: t.key, state: 'verify-pending', accounts: [{ account: 'root', login: 'unreachable', state: 'verify-pending' }] }] }); try { await re(op); } finally { s1(); } assert.deepEqual(holds(t), []); assert.match(await memo(op, t), /재검증 확인 안 됨\(root\) — 비밀번호를 보내기 전에 멈췄습니다/);
  const s2 = answer({ ok: true, results: [] }); try { await re(op); } finally { s2(); } assert.deepEqual(holds(t), ['root']); assert.match(await memo(op, t), /재검증 확인 안 됨\(root\) — 법인 엣지가 결과를 알리지 않았습니다/); assert.equal(row(op, t).state, 'changed');
  // ‘닿지 못함’ · ‘시작하지 않음’ 은 이번에 적은 줄만 지운다 — 앞서 답을 받지 못한 채 남은 줄은 그대로다. 통하면 지우고, 남은 줄이 없을 때 시작하지 않았으면 아무것도 남지 않는다
  const say = async (res) => { const s = answer(res); try { await re(op); } finally { s(); } return holds(t); }; const far = { ok: true, results: [{ key: t.key, state: 'verify-pending', accounts: [{ account: 'root', login: 'unreachable', state: 'verify-pending' }] }] };
  assert.deepEqual(await say(far), ['root']); assert.deepEqual(await say({ ok: false, notStarted: true }), ['root']);
  assert.deepEqual(await say({ ok: true, results: [{ key: t.key, state: 'changed', accounts: [{ account: 'root', login: 'ok', state: 'changed' }] }] }), []); assert.deepEqual(await say({ ok: false, notStarted: true }), []); assert.doesNotMatch(await memo(op, t), /결과를 알리지 않았습니다/, '시작하지 않았다고 알려 왔다 — 회신이 없는 것과 다르다');
  const one = (r) => S.sanitizeResults('verify', [r], ['k']).get('k'); const acc = [{ account: 'root', login: 'ok', state: 'changed' }];
  const g = (r) => one(r).unsent; assert.deepEqual(g({ key: 'k', state: 'changed', accounts: acc, unsent: ['svc', 7, { a: 1 }, 'x'.repeat(500)] }), ['svc']); assert.deepEqual(g({ key: 'k', state: 'changed', accounts: acc }), null, '옛 엣지 — ‘보내지 않은 계정이 없다’ 와 ‘모른다’ 는 다르다'); assert.equal(g({ key: 'k', state: 'changed', accounts: acc, unsent: 'svc' }), null);
});

test('X2 거부된 값은 경유하는 로그인으로도 자동으로 나가지 않는다 — su 로 거부된 root 를 로그인 값으로 다시 보냈다 · 메모는 실제로 한 일만 말한다', async () => {
  const t = add(51); box.set('10.6.0.51|svc', OLD); const op = await ready('X2', [t], { linuxLogin: ['root'], root: true, extra: ['svc'] }); await go(op); box.set('10.6.0.51|root', 'Hand#2'); await L.recordAttempts('', [{ key: t.key, account: 'su:root', fp: await fpOf(NEW), result: 'reject' }]); assert.equal(await L.isStale(t.key, 'root'), true, '전제');
  const n = sent.length; await auto(op); assert.equal(sent.length, n, '아무것도 보내지 않는다'); const m = await memo(op, t); assert.match(m, /^재검증 안 함\(root\) — /); assert.match(m, /재검증 확인 안 됨\(svc\) — 로그인할 계정이나 앞 계정에서 멈춰 보내지 않았습니다/); assert.equal(row(op, t).state, 'changed'); assert.deepEqual(holds(t), []);
  // 사람이 눌러 통하면 su 로 남은 거부도 풀린다 — 그 뒤 주기 재검증이 다시 확인한다
  box.set('10.6.0.51|root', NEW); await re(op); assert.match(await memo(op, t), /재검증 통과/, '전제'); const b = hits('10.6.0.51', 'root', true); await auto(op); assert.equal(hits('10.6.0.51', 'root', true) - b, 1); assert.match(await memo(op, t), /재검증 통과/);
});

test('X2 확인하지 못한 까닭을 섞지 않는다 — 접속하지 못해 시작도 하지 않은 뒤 계정은 ‘시한 초과’ 가 아니고, 로그인할 계정이 거부돼 넣지 않은 계정은 ‘거부’ 가 아니다(둘 다 줄도 남기지 않는다)', async () => {
  const t = add(58); box.set('10.6.0.58|svc', OLD); const op = await ready('X2 까닭', [t], { linuxLogin: ['root'], root: true, extra: ['svc'] }); await go(op); assert.equal(row(op, t).state, 'changed', '전제');
  hooks.beforeLogin = async () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); }; try { await re(op); } finally { hooks.beforeLogin = null; } let m = await memo(op, t); assert.match(m, /재검증 확인 안 됨\(root, svc\) — 비밀번호를 보내기 전에 멈췄습니다/); assert.doesNotMatch(m, /답을 받지/); assert.deepEqual(holds(t), []);
  box.set('10.6.0.58|root', 'Hand#6'); await re(op); m = await memo(op, t); assert.match(m, /재검증 확인 안 됨\(svc\) — 로그인할 계정이나 앞 계정에서 멈춰 보내지 않았습니다/); assert.ok(m.startsWith('재검증에서 원장 값이 거부됨'), '거부된 사실이 맨 앞이다(칸이 300자라 뒤는 잘릴 수 있다)'); assert.doesNotMatch(m, /거부됐거나 그 계정의/); assert.deepEqual(holds(t), ['root'], '보낸 값은 로그인할 계정의 것뿐이다');
  // 비밀번호 방식을 받지 않는 서버 — ‘연결 실패’ 나 ‘앞 계정에서 멈춤’ 이 아니라 그 사실을 말한다(로그인할 계정이 거기서 끝나 시작하지 않은 뒤 계정도)
  const t2 = add(59); box.set('10.6.0.59|svc', OLD); const op2 = await ready('X2 방식', [t2], { linuxLogin: ['root'], root: true, extra: ['svc'] }); await go(op2); assert.equal(row(op2, t2).state, 'changed', '전제'); hooks.open = () => ({ login: 'no-password' }); try { await re(op2); } finally { hooks.open = null; }
  m = await memo(op2, t2); const { REASONS } = await import('../src/pwrotate/classify.js'); assert.ok(m.includes(`재검증 확인 안 됨(root, svc) — ${REASONS['no-password-login'].replaceAll(' · ', ', ')}`), m); assert.match(m, /계정 잠금/, '잠긴 계정 · 접속 제한도 같은 답이다 — 점검의 사유와 같은 글로 말한다'); assert.doesNotMatch(m, /전에 멈췄습니다|멈춰 보내지/); assert.deepEqual(holds(t2), []); assert.equal(row(op2, t2).state, 'changed');
});

test('X2 경유할 계정의 값도 확인할 계정과 같은 규칙이다 — 이 회차가 바꾸지 않은 로그인 계정이라도 보낸 뒤 답이 없었으면 자동으로 다시 넣지 않고, 낡음 표지만 남은 값(시도 기록은 정리됨)도 넣지 않는다 · 원장의 값을 못 연 계정은 그렇게 말한다', async () => {
  const t = add(60); box.set('10.6.0.60|svc', OLD); const op0 = await ready('X2 경유 앞', [t], undefined, { to: V(1) }); await go(op0); await quiet(() => R.closeOp(op0.id)); box.set('10.6.0.60|svc', V(1)); const op = await ready('X2 경유', [t], { linuxLogin: ['root'], root: false, loginSelf: false, extra: ['svc'] }, { from: V(1) }); await go(op); assert.deepEqual([row(op, t).state, box.get('10.6.0.60|root'), box.get('10.6.0.60|svc')], ['changed', V(1), NEW], '전제 — 이 회차는 로그인 계정을 바꾸지 않았다(원장에는 앞 회차의 값)');
  hooks.beforeLogin = async (h, a, say) => { say(); throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }); }; try { await auto(op); } finally { hooks.beforeLogin = null; } assert.deepEqual(holds(t), ['root'], '나간 것은 경유한 값이다'); let n = sent.length; await auto(op); assert.equal(sent.length, n, '경유한 값도 자동으로는 다시 보내지 않는다'); await re(op); assert.equal(sent.length, n + 1); assert.deepEqual(holds(t), []); assert.match(await memo(op, t), /재검증 통과/);
  const t2 = add(61); box.set('10.6.0.61|svc', OLD); const op2 = await ready('X2 낡음', [t2], { linuxLogin: ['root'], root: true, extra: ['svc'] }); await go(op2); await auto(op2); assert.match(await memo(op2, t2), /재검증 통과/, '전제'); await L.markStale(op2.id, t2.key, 'root'); db.run('DELETE FROM attempts WHERE key = ?', t2.key); n = sent.length; await auto(op2); assert.equal(sent.length, n, '낡음 표지만 있어도'); assert.match(await memo(op2, t2), /재검증 확인 안 됨\(svc\) — 로그인할 계정이나 앞 계정에서/);
  await L.clearStale(t2.key, 'root'); const was = db.get("SELECT cur FROM ledger WHERE key = ? AND account = 'svc'", t2.key).cur; db.run("UPDATE ledger SET cur = ? WHERE key = ? AND account = 'svc'", `${was.slice(0, -8)}AAAAAAAA`, t2.key); try { await quiet(() => re(op2)); const m = await memo(op2, t2); assert.match(m, /재검증 안 함\(svc\) — 원장의 값을 열지 못했습니다/); assert.doesNotMatch(m, /재검증 통과/, '한 계정은 확인하지 못했다'); } finally { db.run("UPDATE ledger SET cur = ? WHERE key = ? AND account = 'svc'", was, t2.key); }
});

test('2단계 인증을 요구하는 서버의 재검증 — ‘거부’ 도 ‘답 없음’ 도 아니라고 말하고, 맞다고 한 값이므로 주기 재검증이 계속 본다(설정을 되돌리면 저절로 통과한다). 보내지 않은 계정의 앞 기록은 그대로다', async () => {
  const t = add(70); box.set('10.6.0.70|svc', OLD); const op = await ready('2단계', [t], { linuxLogin: ['root'], root: true, extra: ['svc'] }); await go(op); assert.equal(row(op, t).state, 'changed', '전제');
  hooks.su = () => { throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }); }; try { await re(op); } finally { hooks.su = null; } assert.deepEqual(holds(t), ['svc'], '전제 — svc 는 보낸 뒤 답이 없었다'); let asked = 0; hooks.open = (h, a, say) => { asked += 1; say(); return { login: 'more-auth', accepted: true }; };   // accepted = 서버가 그 값을 받아들였다고 밝혔다(partial success)
  try { await re(op); assert.equal(asked, 1); const m = await memo(op, t); assert.match(m, /재검증 확인 안 됨\(svc\) — 서버가 비밀번호 말고 다른 인증도 요구해 들어가지 못했습니다\(2단계 인증\)/); assert.doesNotMatch(m, /답을 받지|거부됐거나|거부됨/); assert.equal(row(op, t).state, 'changed'); assert.deepEqual(holds(t), ['svc'], '맞다고 한 root 는 남지 않고, 이번에 보내지 않은 svc 의 앞 기록은 지우지 않는다'); await auto(op); assert.equal(asked, 2, '주기 재검증도 본다');
    // 받아들였다고 밝히지 않은 서버(PAM 이 비밀번호를 받은 뒤 인증번호를 묻는다) — 맞는지 모르고, 넣을 때마다 서버의 실패가 하나씩 쌓인다: 자동으로는 되풀이하지 않는다
    hooks.open = (h, a, say) => { asked += 1; say(); return { login: 'more-auth' }; }; await re(op); assert.equal(asked, 3); assert.match(await memo(op, t), /재검증 확인 안 됨\(root, svc\) — 서버가 비밀번호 말고 다른 인증도 요구해/); assert.deepEqual(holds(t), ['root', 'svc']); await auto(op); assert.equal(asked, 3, '맞는지 모르는 값을 자동으로 또 보내지 않는다'); } finally { hooks.open = null; }
  await re(op); assert.match(await memo(op, t), /재검증 통과/); assert.deepEqual(holds(t), []);
});

test('U6 엣지에 주는 것과 안내 — 저장을 끈 회차에는 지문도 열쇠도 싣지 않는다 · 값이 다르다고 답한 VM 은 게스트 계정 설정에서, 나머지는 엣지의 등록부에서 고치라고 한다', async () => {
  const a = target('x:k-1', 'k-1', '10.7.9.1', 'edge:ek'); const v = { ...target('vm:vcK:vm-7', 'k-2', '10.7.9.2', 'edge:ek'), kind: 'vm-linux' }; for (const h of ['10.7.9.1', '10.7.9.2']) box.set(k(h, 'root'), OLD); const log = []; let said = null; const stop = edge('ek', () => [], log, () => said);
  try { set({ credSync: false }); let op = await ready('U6 끔', [a]); await go(op); await re(op); assert.ok(log.length >= 3); assert.deepEqual(log.map((l) => [l.markKey, l.over[a.key]]), log.map(() => [undefined, undefined])); set(); for (const h of ['10.7.9.1', '10.7.9.2']) box.set(k(h, 'root'), OLD); await quiet(() => R.closeOp(op.id));
    op = await ready('U6 안내', [a, v]); await go(op); said = [a, v].map((x) => ({ key: x.key, account: 'root', code: 'differs' })); await re(op); assert.match(await memo(op, v), /이 엣지에 내려보내는 게스트 계정 설정/); assert.doesNotMatch(await memo(op, a), /게스트 계정 설정/); assert.match(await memo(op, a), /법인 엣지의 비밀번호가 바꾼 값과 다름/); } finally { set(); stop(); }
});

test('X3 두 회차보다 앞의 백업을 되돌려도 알아본다 — 지나온 값의 지문은 원장에 남고(값은 아니다), 이 칸이 없던 판이 확정한 값도 이력으로 가린다', async () => {
  const t = add(52); const ops = []; for (const i of [1, 2, 3]) { const op = await ready(`X3 ${i}`, [t], undefined, { from: i === 1 ? OLD : V(i - 1), to: V(i) }); await go(op); await quiet(() => R.closeOp(op.id)); ops.push(op); } const op = ops[2]; assert.equal(await left(op), 0, '전제'); const past = db.get('SELECT past FROM ledger WHERE key = ?', t.key).past; for (const v of [OLD, V(1), V(2)]) assert.deepEqual([past.includes(await fpOf(v)), past.includes(L.edgeMark(await L.edgeKey(), v))], [true, true], '원장의 지문과 엣지와 함께 쓰는 지문'); for (const v of [OLD, V(1), V(2), V(3)]) assert.ok(!past.includes(v)); assert.ok(!past.includes(await fpOf(V(3))), '지금 값은 지나온 값이 아니다');
  for (const v of [OLD, V(1), V(2)]) { save(t, { password: v }); assert.equal((await see(op)).back, 1, v); await re(op); assert.equal(pwOf(t), V(3), v); } save(t, { password: 'Person#9' }); assert.deepEqual([(await see(op)).back, (await see(op)).text], [0, ''], '사람이 넣은 다른 값은 말하지 않는다');
  db.run('UPDATE ledger SET past = NULL, seen = NULL WHERE key = ?', t.key); save(t, { password: V(1) }); assert.equal((await see(op)).again, 1, '옛 판이 확정한 값 — 이력에 있다'); save(t, { password: OLD }); assert.equal((await see(op)).left, 0, '알 수 없는 것(옛 판의 두 회차 앞 첫 값)은 지어내지 않는다');
});

test('X5 로그인할 계정이 거부된 서버의 저장하지 못한 계정 — 재검증으로 저장된다고 하지 않고 직접 넣으라고 한다 · 그 로그인이 되살아나면 재검증이 저장한다', async () => {
  const t = add(53, { username: 'svc' }); box.set('10.6.0.53|svc', OLD); const op = await failed('X5', t, { linuxLogin: ['root'], root: true, extra: ['svc'] }); assert.equal((await see(op)).again, 1, '전제'); box.set('10.6.0.53|root', 'Hand#3'); await re(op); assert.equal(row(op, t).state, 'check'); let u = await see(op); assert.deepEqual([u.again, u.hand, u.left], [0, 1, 1]); assert.match(await memo(op, t), /로그인할 계정이 거부돼 재검증으로 확인할 수 없습니다/);
  // 원장의 값을 직접 넣으면 끝난다 / 로그인이 되살아나면(그 값이 다시 통하면) 재검증이 저장한다
  save(t, { password: NEW }); assert.equal(await left(op), 0); save(t, { password: OLD }); box.set('10.6.0.53|root', NEW); await L.clearStale(t.key, 'root'); await L.recordAttempts('', [{ key: t.key, account: 'root', fp: await fpOf(NEW), result: 'ok' }]); await re(op); assert.equal(pwOf(t), NEW); u = await see(op); assert.deepEqual([u.left, u.text], [0, '']);
  // 표지를 지우지 않아도 같다 — 시도 창이 지난 뒤 사람이 누르면 되살아난 로그인으로 들어가 저장한다(‘직접 확인’ 으로 셌어도 다시 저장할 계정에서 빼지 않는다)
  save(t, { password: OLD }); await L.markStale(op.id, t.key, 'root'); db.run('DELETE FROM attempts WHERE key = ?', t.key); db.run("UPDATE op_targets SET state = 'check' WHERE op_id = ? AND key = ?", op.id, t.key); assert.equal((await see(op)).hand, 1, '전제'); await re(op); assert.equal(pwOf(t), NEW);
  // 게스트로 붙는 Windows 는 계정마다 자기 비밀번호로 확인한다 — 로그인할 계정의 거부가 다른 계정을 막지 않는다
  X._setChannelsForTest(() => ({ guest: winChan() })); try { const w = { ...winRow(93), vcenterId: 'vcW', corp: 'vcW', corpName: 'vcW' }; G.saveGpuGuestSettings({ enabled: true, vcenters: { vcW: { username: '', password: '', vms: { 'vm-93': { username: 'svcmon', password: OLD } } } } }); const ow = await ready('X5 창', [w], { winLogin: ['Administrator'], extra: ['svcmon'] }); const undo = regFull(GF); try { await go(ow); } finally { undo(); } assert.equal((await see(ow)).again, 1, '전제'); await L.markStale(ow.id, w.key, 'Administrator'); u = await see(ow); assert.deepEqual([u.again, u.hand], [1, 0]); } finally { X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), idrac: chan(), redfish: chan() })); }
});

test('X6 저장하기 직전에 사람이 고친 값도 ‘확정할 때 포탈에 있던 값’ 이다 — 잠깐 나눠 쓰는 사본만 보고 적어 재검증이 저장할 서버를 직접 확인하라고 했다', async () => {
  const ts = [add(54), add(55)]; const op = await ready('X6', ts); let undo = () => {}; hooks.change = (x) => { if (x.host === '10.6.0.55') { save(ts[1], { password: 'Hand#4' }); undo = regFull(); } return null; }; try { await go(op); } finally { hooks.change = null; undo(); }
  assert.equal(pwOf(ts[1]), 'Hand#4', '전제'); const u = await see(op); assert.deepEqual([u.again, u.hand], [2, 0]); await re(op); assert.equal(pwOf(ts[1]), NEW); assert.equal(await left(op), 0);
  // 묶음이 나뉘면 앞 묶음이 읽은 사본을 나눠 쓴다 — 그 사본은 사람이 방금 고친 값을 모른다
  set({ batchSize: 1 }); try { const t2 = [add(56), add(57)]; const op2 = await ready('X6b', t2); hooks.change = (x) => { if (x.host === '10.6.0.57') { save(t2[1], { password: 'Hand#5' }); undo = regFull(); } return null; }; try { await go(op2); } finally { hooks.change = null; undo(); }
    assert.deepEqual(t2.map(pwOf), [NEW, 'Hand#5'], '전제'); const u2 = await see(op2); assert.deepEqual([u2.again, u2.hand], [1, 0]); await re(op2); assert.equal(pwOf(t2[1]), NEW); } finally { set(); }
});

const cfBroken = async (fn) => quiet(async () => { const good = fs.readFileSync(CF); fs.writeFileSync(CF, '{ "e9": '); AG._reloadGpuGuestConfigForTest(); try { return await fn(good); } finally { fs.writeFileSync(CF, good); AG._reloadGpuGuestConfigForTest(); } });
test('Y1 · Y2 배포 사본을 못 읽을 때 — 계정 둘을 바꾸는 회차도 시작 전 판정과 저장이 같은 답을 낸다(묶음마다 멈췄다) · 사본은 모른다고 말하고, 되돌린 뒤에는 저장하지 못한 서버로 센다', async () => {
  G.saveGpuGuestSettings({ enabled: true, vcenters: { vcY: { username: 'root', password: OLD, vms: {} } } }); AG.setAssignedGpuGuest('e9', { enabled: true, vcenters: { vcY: { username: 'root', password: OLD } } }); const at = (n) => ({ ...guestRow(n), vcenterId: 'vcY', corp: 'vcY', corpName: 'vcY' }); const rows = [91, 92].map(at); for (const n of [91, 92]) box.set(`10.8.0.${n}|admin`, OLD); set({ batchSize: 1 });
  let op; try { op = await ready('Y1', rows, { linuxLogin: ['root'], root: true, extra: ['admin'] }); await cfBroken(async () => { const o = await go(op); assert.deepEqual(rows.map((r) => row(op, r).state), ['changed', 'changed'], o.note); const u = await see(op); assert.deepEqual([u.unread, u.left], [2, 0]); assert.match(u.text, /읽지 못해 확인하지 못한 서버 2대/); assert.match(await memo(op, rows[0]), /저장된 비밀번호를 읽지 못함\(gpu-guest-edge\)/); await U.unsavedOf(await O.opRow(op.id), { settle: true }); assert.equal(kept(op, rows[0]), false, '사본을 모르는 채 적었다고 하지 않는다'); }); } finally { set(); }
  assert.equal((await see(op)).again, 2, '사본에는 옛 비밀번호가 남아 있다'); await re(op); assert.deepEqual([await left(op), copyPw(rows[0]), copyPw(rows[1])], [0, NEW, NEW]);
});

test('Y5 · Y7 메모와 안내 — 사본에 쓰지 못했으면 ‘갱신 예약’ 이라고 하지 않는다 · 엣지의 거절은 그 저장처를 가리킨다(코드만 받는다 — 모르는 코드 · 옛 엣지는 일반 안내)', async () => {
  const e = { notes: ['저장 계정 갱신 실패(gpu-guest-edge)'], where: new Set(['gpu-guest-edge']) }; assert.equal(U.withNotes('엣지 배포 사본 갱신 예약(gpu-guest-edge) · 저장 계정 갱신(gpu-guest)', e), '저장 계정 갱신 실패(gpu-guest-edge) · 저장 계정 갱신(gpu-guest)');
  const ask = async (extra) => { const p = E.enqueueEdgeJob('ey', 'change', { targets: [{ key: 'y:1' }] }, { targets: {} }); const j = E.takeEdgeJobs('ey', { startAck: true })[0]; E.completeEdgeJob(j.id, 'ey', { ok: false, notStarted: true, code: 'store-refused', reason: '엣지의 원문', ...extra }); return (await p).reason; };
  assert.match(await ask({ where: 'gpu-guest', why: 'registry-unreadable' }), /그 엣지의 게스트 계정 설정\(gpu-guest\.json\)을 읽지 못했습니다/); assert.match(await ask({ where: 'idrac', why: 'key-changed' }), /iDRAC 등록부\(idrac\.json\)를 암호화 키가 저장할 때의 키와 달라/); for (const x of [{}, { where: 'constructor', why: 'toString' }, { where: { a: 1 }, why: 7 }, { where: 'idrac', why: '<b>' }, { where: 'new-store', why: 'key-changed' }]) { const m = await ask(x); assert.match(m, /그 엣지의 설정 › 보안 › 키볼트와 디스크 여유를 확인하세요\.$/); assert.doesNotMatch(m, /원문|<b>/); }
});

test('Y1 일부 계정만 바뀐 서버(변경됨이 아님) — 엣지가 ‘다르다’ · ‘못 읽었다’ 고 한 계정도 재검증이 다시 묻는다: 안내대로 엣지를 고치면 표시가 지워진다. 거부되면 포탈에 저장하지 못했다고 말하지 않는다', async () => {
  const t = target('x:y-1', 'y-1', '10.7.8.21', 'edge:ey'); box.set('10.7.8.21|root', OLD); let said = null; const log = []; const stop = edge('ey', () => [], log, () => said);
  try { const op = await ready('Y1', [t]); await go(op); assert.equal(await left(op), 0, '전제'); db.run("UPDATE op_targets SET state = 'failed' WHERE op_id = ?", op.id);
    for (const [code, kind] of [['differs', 'hand'], ['unreadable', 'unread']]) { db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?', JSON.stringify({ root: code }), op.id); let u = await see(op); assert.deepEqual([u[kind], u.again, u.edge], [1, 0, 0], code); assert.match(u.text, /‘재검증’ 을 눌러야 확인됩니다/, code); const n = log.length; await re(op); assert.equal(log.length, n + 1, `${code} — 다시 물었다`); u = await see(op); assert.deepEqual([u[kind], u.left, u.text], [0, 0, ''], code); }
    // 사람이 넣은 값이 그대로면 덮지 않고 표시도 남는다
    disk.set(t.key, 'Person#21'); db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?', '{"root":"differs"}', op.id); await re(op); assert.deepEqual([disk.get(t.key), (await see(op)).hand], ['Person#21', 1]);
    box.set('10.7.8.21|root', 'Else#21'); await re(op); assert.doesNotMatch(await memo(op, t), /거부될 때 포탈에는/, '엣지의 값은 지금 모른다 — 저장돼 있지 않았다고 단정하지 않는다'); assert.equal((await see(op)).hand, 0, '거부된 값은 세지 않는다');
    // 상태가 ‘확인 필요’ 로 바뀌지 않는 서버다 — 다르다던 표시마저 사라지므로 거부를 메모로 말한다(재현: 화면에 아무 말이 없었다). 다음 재검증이 통하면 거둔다
    assert.match(await memo(op, t), /^재검증 거부\(root\) — 바꾼 비밀번호로 로그인되지 않았습니다\(\d{4}-\d\d-\d\dT\d\d:\d\dZ\)\. 장비의 비밀번호를 확인하세요$/); assert.equal(row(op, t).state, 'failed');
    // 안내대로 장비를 맞춰도 거부된 값은 다시 보내지 않는다 — 글은 지난 일뿐이라 틀린 말이 되지 않는다(‘로그인되지 않습니다’ · ‘다시 보내지 않습니다’ · ‘그 뒤로 확인되지 않음’ 이라고 하던 판)
    box.set('10.7.8.21|root', NEW); disk.set(t.key, NEW); const n = log.length; await assert.rejects(re(op), /재검증할 서버가 없습니다/); assert.equal(log.length, n); assert.match(await memo(op, t), /^재검증 거부\(root\)/); assert.doesNotMatch(await memo(op, t), /그 뒤로|마지막 거부/);
    db.run('DELETE FROM ledger_stale WHERE key = ?', t.key); db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?', '{"root":"write-failed"}', op.id); box.set('10.7.8.21|root', 'Else#22'); await re(op); const m = await memo(op, t); assert.match(m, /^재검증 거부\(root\) .* · 거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다\(root\)/); } finally { stop(); }
});

test('계정이 여럿인 서버의 거부 메모 — 다른 계정만 다시 본 재검증이 거두지 않는다 · 두 계정이 함께 거부되면 둘 다 말하고, 저장돼 있지 않았던 계정을 밝힌다 · 통한 계정은 빠진다', async () => {
  let said = []; const stop = edge('ey2', () => [], [], () => said); const mk = async (name, ip) => { const t = target(`x:${name}`, name, ip, 'edge:ey2'); for (const a of ['mon', 'root', 'ops']) box.set(`${ip}|${a}`, OLD); const op = await ready(name, [t], { linuxLogin: ['mon'], loginSelf: true, root: true, extra: ['ops'] }); await go(op); db.run("UPDATE op_targets SET state = 'failed', detail = '일부만 바뀜' WHERE op_id = ?", op.id); return { t, op, told: (o) => db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?', JSON.stringify(o), op.id) }; };
  try {
    const { t, op, told } = await mk('y-2', '10.7.8.22'); told({ root: 'differs', ops: 'differs' }); said = [{ key: t.key, account: 'ops', code: 'differs' }]; box.set('10.7.8.22|root', 'Else#1'); await re(op); const first = await memo(op, t); assert.match(first, /재검증 거부\(root\)/); assert.match(first, /일부만 바뀜/);
    await re(op); const again = await memo(op, t); assert.match(again, /재검증 거부\(root\)/, 'ops 만 다시 봤다 — root 의 거부는 그대로다'); assert.equal(again.split('재검증 거부').length, 2, '겹쳐 적지 않는다');
    db.run('DELETE FROM ledger_stale WHERE key = ?', t.key); box.set('10.7.8.22|root', NEW); await re(op); assert.doesNotMatch(await memo(op, t), /재검증 거부/, '표지가 풀리고 로그인이 통하면 거둔다');
    const b = await mk('y-3', '10.7.8.23'); said = []; b.told({ root: 'differs', ops: 'write-failed' }); for (const a of ['root', 'ops']) box.set(`10.7.8.23|${a}`, 'Else#1'); await re(b.op); const m = await memo(b.op, b.t); assert.match(m, /재검증 거부\(ops, root\)/); assert.match(m, /저장돼 있지 않았습니다\(ops\)/);
  } finally { stop(); }
});

test('Y2 경유할 로그인 계정이 2단계 인증에 막혔던 서버 — 서버가 맞다고 한 값이므로 붙들지 않는다: 설정을 되돌리면 다음 주기 재검증이 저절로 통과한다(엣지의 회신도 같다)', async () => {
  for (const exec of ['local', 'edge:ev']) {
    const ip = exec === 'local' ? '10.6.0.75' : '10.7.8.31'; const t = exec === 'local' ? add(75) : target('x:v-1', 'v-1', ip, exec); for (const a of ['root', 'svc']) box.set(k(ip, a), OLD); const stop = exec === 'local' ? () => {} : edge('ev', () => []);
    try { const op0 = await ready(`Y2 앞 ${exec}`, [t], undefined, { to: V(1) }); await go(op0); await quiet(() => R.closeOp(op0.id)); box.set(k(ip, 'svc'), V(1)); const op = await ready(`Y2 ${exec}`, [t], { linuxLogin: ['root'], root: false, loginSelf: false, extra: ['svc'] }, { from: V(1) }); await go(op); assert.deepEqual([row(op, t).state, box.get(k(ip, 'root'))], ['changed', V(1)], '전제 — root 는 경유 계정이다');
      let asked = 0; hooks.open = (h, a, say) => { asked += 1; say(); return { login: 'more-auth', accepted: true }; }; try { await auto(op); } finally { hooks.open = null; } assert.equal(asked, 1); assert.match(await memo(op, t), /2단계 인증/); assert.deepEqual(holds(t), [], exec); assert.equal(db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND account = 'root' AND result NOT IN ('ok', 'reject')", t.key).n, 0, '시도 기록에는 맞음 · 거부만');
      const n = sent.length; await auto(op); assert.ok(sent.length > n, '다시 본다'); assert.match(await memo(op, t), /재검증 통과/, exec); } finally { stop(); }
  }
  // 첫 검증(재검증이 아님)에서 막힌 경유 — 시도 기록에는 맞음 · 거부만 남긴다(막힌 것은 어느 쪽도 아니다)
  const t = add(76); box.set('10.6.0.76|svc', OLD); const op0 = await ready('Y2 첫 앞', [t], undefined, { to: V(1) }); await go(op0); await quiet(() => R.closeOp(op0.id)); box.set('10.6.0.76|svc', V(1)); const op = await ready('Y2 첫', [t], { linuxLogin: ['root'], root: false, loginSelf: false, extra: ['svc'] }, { from: V(1) }); hooks.change = (x, p) => { box.set(k(x.host, p.account), p.newValue); hooks.beforeLogin = hooks.su = () => { throw new Error('ECONNRESET'); }; return { ok: false, unknown: true }; }; try { await go(op); } finally { hooks.change = null; hooks.beforeLogin = null; hooks.su = null; } assert.match(row(op, t).state, /^(sent|verify-pending)$/, '전제 — 결과를 모른다'); db.run('DELETE FROM attempts WHERE key = ?', t.key);
  let shut = 0; hooks.open = (h, a, say) => { shut += 1; say(); return { login: 'more-auth' }; }; try { await quiet(async () => { const p = await R.startVerify(op.id, {}); await p.done; }); } finally { hooks.open = null; } assert.equal(shut, 1, '전제'); assert.deepEqual(db.all('SELECT account, result FROM attempts WHERE key = ?', t.key), []);
  const { sanitizeResults } = await import('../src/pwrotate/sanitize.js'); const via = (login) => sanitizeResults('verify', [{ key: 'k', state: 'verify-pending', accounts: [], via: { account: 'root', login } }], ['k']).get('k').via; for (const l of ['ok', 'reject', 'no-password', 'more-auth']) assert.deepEqual(via(l), { account: 'root', login: l }); for (const l of ['timeout', 'unreachable', 'x', null]) assert.equal(via(l), undefined, String(l));
});

test('거부 메모가 지금도 맞는가 — 로그인할 계정은 시도 창이 지나면 다시 나가므로 앞일을 단정하지 않고 시각이 새 거부의 것이다 · 통하면 ‘재검증 거부’ 를 거둔다 · 거부됐을 때의 다른 글은 이 회차가 바꾼 계정이 모두 통했을 때만 거둔다(보내지 못한 계정이 있으면 남긴다) · 뒤 회차가 다시 바꾼 값의 거부를 앞 회차가 자기 일로 말하지 않는다', async () => {
  const st = (op, t) => db.get('SELECT state, detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, t.key); const staleOf = (t) => db.all('SELECT account FROM ledger_stale WHERE key = ? ORDER BY account', t.key).map((r) => r.account); const min = (ts) => new Date(ts).toISOString().slice(0, 16);
  const later = (h) => { const d = h * 3_600_000; for (const tb of ['attempts', 'ledger_stale', 'reverify_sent']) db.run(`UPDATE ${tb} SET ts = ts - ?`, d); };
  let said = []; let stop = edge('mm', () => [], [], () => said);
  try {
    const t = target('x:mm', 'mm', '10.7.12.3', 'edge:mm'); for (const a of ['mon', 'root', 'ops']) box.set(k(t.ip, a), OLD);
    const op = await ready('메모 회차', [t], { linuxLogin: ['mon'], loginSelf: true, root: true, extra: ['ops'] }); said = ['mon', 'ops'].map((account) => ({ key: t.key, account, code: 'write-failed' })); await go(op);
    box.set(k(t.ip, 'mon'), 'Else#1'); await re(op); await R.resolveUnchanged(op.id, t.key); assert.match(st(op, t).detail, /원장 값이 거부됨/); assert.match(st(op, t).detail, /거부될 때 포탈에는 바꾼 값이 저장돼 있지 않았습니다\(mon\)/); said = said.slice(1); later(3); let n = sent.length; await re(op); const d = st(op, t).detail; const last = Math.max(...db.all("SELECT ts FROM attempts WHERE key = ? AND account = 'mon' AND result = 'reject'", t.key).map((r) => r.ts));
    assert.ok(sent.slice(n).some((x) => /\|mon\|false$/.test(String(x))), `창이 지나 다시 나갔다: ${sent.slice(n)}`); assert.match(d, /재검증 거부\(mon\)/); assert.ok(d.includes(`(${min(last)}Z)`), d);
    later(3); box.set(k(t.ip, 'mon'), NEW); n = sent.length; await re(op); assert.ok(sent.slice(n).some((x) => /\|mon\|true$/.test(String(x))), '로그인이 통했다'); assert.deepEqual(staleOf(t), []); assert.doesNotMatch(st(op, t).detail, /재검증 거부/); assert.match(st(op, t).detail, /원장 값이 거부됨/, 'root 는 앞 계정에서 멈춰 그 뒤로 확인된 적이 없다 — 조용해지면 안 된다');
    said = ['root', 'ops'].map((account) => ({ key: t.key, account, code: 'differs' })); db.run('UPDATE op_targets SET edge_unsaved = ? WHERE op_id = ?', '{"mon":"differs","root":"differs","ops":"differs"}', op.id); await re(op); assert.doesNotMatch(st(op, t).detail || '', /재검증 거부|원장 값이 거부됨|거부될 때 포탈에는/, '셋이 이번에 모두 통했다');
  } finally { stop(); }
  said = []; stop = edge('mn', () => [], [], () => said); const V2 = 'Zx9#Gen-2-2026abc';
  try {
    const t = target('x:mn', 'mn', '10.7.12.4', 'edge:mn'); for (const a of ['mon', 'root', 'ops', 'zapp']) box.set(k(t.ip, a), OLD); hooks.change = (x, p) => (p.account === 'zapp' ? { ok: false, code: 'policy' } : null);
    const op = await ready('앞 회차 메모', [t], { linuxLogin: ['mon'], loginSelf: true, root: true, extra: ['ops', 'zapp'] }); said = [{ key: t.key, account: 'ops', code: 'write-failed' }]; await go(op); hooks.change = null; await quiet(() => R.closeOp(op.id));
    const op2 = await ready('뒤 회차 메모', [t], { linuxLogin: ['mon'], loginSelf: true, root: true, extra: [] }, { to: V2 }); await go(op2); box.set(k(t.ip, 'root'), 'Else#1'); await re(op2); assert.deepEqual(staleOf(t), ['root']); await re(op); assert.doesNotMatch(st(op, t).detail || '', /재검증 거부/, st(op, t).detail);
  } finally { stop(); hooks.change = null; }
  // 로그인할 계정은 거부 표지가 있으면 재검증 목록이 아니라 경유로만 나간다 — 경유로 통한 것도 통한 것이다(빼고 세던 판은 모두 통해도 글이 영영 남았다)
  said = ['mon', 'ops'].map((account) => ({ key: 'x:mp', account, code: 'write-failed' })); stop = edge('mp', () => [], [], () => said);
  try {
    const t = target('x:mp', 'mp', '10.7.12.5', 'edge:mp'); for (const a of ['mon', 'ops']) box.set(k(t.ip, a), OLD); const op = await ready('경유 메모', [t], { linuxLogin: ['mon'], loginSelf: true, root: false, extra: ['ops'] }); await go(op);
    box.set(k(t.ip, 'mon'), 'Else#1'); await re(op); await R.resolveUnchanged(op.id, t.key); assert.match(st(op, t).detail, /원장 값이 거부됨/); assert.match(st(op, t).detail, /저장돼 있지 않았습니다\(mon\)/);
    later(3); await re(op); assert.match(st(op, t).detail, /원장 값이 거부됨/, '아직 거부된다'); later(3); box.set(k(t.ip, 'mon'), NEW); said = []; const q = sent.length; await re(op); assert.deepEqual(sent.slice(q, q + 1).map(String), [`${t.ip}|mon|true`], '전제 — 경유로 나갔다'); assert.doesNotMatch(st(op, t).detail || '', /재검증 거부|원장 값이 거부됨|거부될 때 포탈에는/, '두 계정이 모두 통했다');
  } finally { stop(); }
});

test('거부 표지를 지우고 고치는 규칙(recordAttempts) — 원장의 현재 값으로 통한 재검증만 지운다: 사전 점검의 통과 · 다른 값의 통과 · 다른 계정은 그대로 · su 로 통한 것도 그 계정의 값이다 · 다시 거부되면 시각만 고치고 이력은 늘리지 않는다', async () => {
  const L = await import('../src/pwrotate/ledger.js'); const key = 'x:mark'; const cur = 'Cur#Value-1'; const [fp, old] = [await L.fingerprint(cur), await L.fingerprint('Old#Value-1')]; const marks = () => db.all('SELECT account, ts FROM ledger_stale WHERE key = ? ORDER BY account', key); const names = () => marks().map((r) => r.account); const hist = () => db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND event = 'reverify-reject'", key).n;
  for (const account of ['root', 'mon']) { await L.planValues('mark-op', 'mark', [{ key, account, value: cur }]); await L.markSent('mark-op', key, account); assert.equal((await L.commitVerified('mark-op', 'mark', key, account, { oldValue: 'Old#Value-1' })).ok, true); await L.markStale('mark-op', key, account); }
  const at = (account, f, result) => ({ key, account, fp: f, result }); assert.deepEqual(names(), ['mon', 'root']); const n = hist();
  await L.recordAttempts('mark-op', [at('root', fp, 'ok')]); assert.deepEqual(names(), ['mon', 'root'], '사전 점검의 통과'); await L.recordAttempts('mark-op', [at('root', old, 'ok')], { clear: true }); assert.deepEqual(names(), ['mon', 'root'], '다른 값으로 통했다 — 원장의 값이 맞다는 뜻이 아니다');
  db.run('UPDATE ledger_stale SET ts = 5 WHERE key = ?', key); await L.recordAttempts('mark-op', [at('root', old, 'reject')], { clear: true }); assert.deepEqual(marks().map((r) => r.ts), [5, 5]); await L.recordAttempts('mark-op', [at('root', fp, 'reject')], { clear: true }); assert.deepEqual(marks().map((r) => r.ts > 5), [false, true]); assert.equal(hist(), n);
  await L.recordAttempts('mark-op', [at('su:root', fp, 'ok')], { clear: true }); assert.deepEqual(names(), ['mon']); await L.recordAttempts('mark-op', [at('mon', fp, 'reject'), at('mon', fp, 'ok')], { clear: true }); assert.deepEqual(names(), [], '한 번에 거부와 통과가 함께 오면 뒤의 것이 이긴다');
});

test('회차 요약의 갈래(unsavedSummary) — 할 일이 다른 것은 줄을 나눈다 · 한 덩어리 글은 그 줄들을 이은 것이다 · 없으면 빈 목록', () => {
  const e = (...kinds) => ({ kinds: new Set(kinds) }); const s = U.unsavedSummary(new Map([['a', e('again')], ['b', e('hand')], ['c', e('back')], ['d', e('unread')], ['e', e('edge', 'hand')]]));
  assert.deepEqual(s.lines.map((x) => /^[^—]*서버 \d+대/.exec(x)[0]), ['바뀐 비밀번호를 포탈에 저장하지 못한 서버 2대', '저장된 비밀번호를 직접 확인할 서버 2대', '포탈의 비밀번호가 바꾸기 전의 값으로 돌아간 서버 1대', '포탈(또는 법인 엣지)에 저장된 비밀번호를 읽지 못해 확인하지 못한 서버 1대']);
  assert.equal(s.text, s.lines.join(' ')); assert.equal(s.left, 3); assert.deepEqual(U.unsavedSummary(new Map()).lines, []);
});

// 랙 실장도 — 2026-12-23 76회차 L 축(등록 · 재검증). R76L-2(ESXi — 못 읽는 vCenter)는 rackR76Sfix1223 의 첫 시험이 함께 본다.
//   R76L-1(75회차가 만듦): 한 장비가 스캔과 파일로 두 번 등록되어 있으면 '이름이 같은 iDRAC 이 둘' 로 보고, OS 주소를 옮기는 맞는 행을 거부했다(이름까지 바꾸면 OS 등록이 둘이 됐다).
//   R76L-3(75회차가 덜 고친 것): 저장한 비밀번호를 열지 못하는 포탈의 자동 재검증이 한 대도 접속하지 않고 '봤다' 로 적고 끝냈다.
//   R76L-4(v3.93 부터): 다른 회차가 바꾸는 중인 서버를 재검증이 말없이 빼고 회차를 끝난 것으로 적었다.
//   R76L-5(v3.92 부터): 묶음의 결과를 한 덩어리로 적어 iDRAC 2,000대 회차에서 이벤트 루프가 0.4초씩 멈췄다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr76l', {}); const { S, R, L, DB, KS, BM, IDR, fleet, sent, hook, targets, note, run, close, addI, addB, look, up, scan } = G; after(() => G.done());
const { makeRowIdentity } = await import(`${S}/bmusage/onboard/rowIdentity.js`); const db = await DB.pwDb(); const real = Date.now; const warn = console.warn;
const over = (id) => !!JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg).reverifiedAt; const due = (id) => db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - 1000, id);
const first = async (op, k) => ((await targets(op)).get(k).detail || '').split(' · ')[0];
/** 재검증 때가 된 지 h 시간 뒤의 주기 한 번 — 그동안 접속한 주소와 콘솔 줄. */
const at = async (id, h) => { const said = []; Date.now = () => real() + h * 3_600_000; console.warn = (...a) => { said.push(a.join(' ')); }; const n = sent.length; try { await R.tick(); for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); } finally { Date.now = real; console.warn = warn; } return { to: sent.slice(n).map((x) => x[0]), said: said.filter((x) => x.includes('재검증')) }; };

test('R76L-1 스캔과 파일로 두 번 등록된 한 장비 — OS 주소를 옮기는 행도, 이름까지 바꾸는 행도 그 서버를 고친다(OS 등록이 둘이 되지 않는다)', async () => {
  KS.saveAccount({ name: 'co', kind: 'os', username: 'mon', password: 'PO' }, { by: 't' });
  scan('10.85.1.1', 'DUPL001', 'vcC', 'P1', 'dup1'); IDR.importServers([{ id: 'DUPL001', name: 'dup1', host: 'https://10.85.1.1', username: 'root', password: 'P1', vcenterId: 'vcC', serviceTag: 'DUPL001' }], 'merge'); addB('dup1', '10.86.1.1');
  assert.equal(IDR.loadRegistry().filter((e) => String(e.host).includes('10.85.1.1')).length, 2, '두 번 등록되는 꼴이 아니면 이 시험은 뜻이 없다'); const os = () => BM.listBmServersRaw().filter((e) => e.host.startsWith('10.86.1.')).map((e) => [e.name, e.host]);
  const one = (await up(['dup1,KR-CENTRAL,10.85.1.1,,DUPL001,10.86.1.2,,co,,'])).rows[0]; assert.equal(one.action, 'update', one.reason); assert.deepEqual(os(), [['dup1', '10.86.1.2']]);
  const two = (await up(['dup1new,KR-CENTRAL,10.85.1.1,,DUPL001,10.86.1.3,,co,,'])).rows[0]; assert.equal(two.action, 'update', two.reason); assert.deepEqual(os(), [['dup1new', '10.86.1.3']]);
});

test('R76L-1 두 번 등록된 한 장비와 이름만 같은 두 장비를 가른다 — 태그가 다르면 주소가 같아도 두 장비, 태그를 모르면 주소로 잇는다', () => {
  const idKey = (h) => String(h).replace('https://', ''); const o = { name: 'n1', host: '10.9.9.1', vcenterId: 'c' }; const I = (tag, host, vcenterId = 'c') => ({ id: `${tag}${host}`, name: 'n1', serviceTag: tag, host, vcenterId });
  const ask = (idr, more = {}) => { const w = makeRowIdentity({ idr, osr: [o], idracKeyOf: idKey, hostKeyOf: idKey, ...more }).of({ name: 'n1', vc: 'c', tag: idr[0].serviceTag, ik: idKey(idr[0].host), oh: '10.9.9.2' }); return [w.many, w.exOs === o]; };
  const same = ['', true]; const two = ['pair', false]; const A = 'TAGAAA1'; const B = 'TAGBBB2';
  for (const [what, idr, want] of [['한 번 등록', [I(A, 'x')], same], ['태그 · 주소가 같다', [I(A, 'x'), I(A, 'x')], same], ['태그가 같고 주소가 다르다(옮긴 뒤 다시 스캔)', [I(A, 'x'), I(A, 'y')], same], ['주소가 같고 한쪽 태그를 모른다', [I(A, 'x'), I('', 'x')], same], ['태그를 아는 것이 뒤에 온다', [I('', 'x'), I(A, 'x'), I(A, 'y')], same],
    ['건너서 이어진다(x–A–y)', [I('', 'x'), I('', 'y'), I(A, 'x'), I(A, 'y')], same], ['태그가 다르다', [I(A, 'x'), I(B, 'y')], two], ['주소는 같은데 태그가 다르다', [I(A, 'x'), I(B, 'x')], two], ['태그를 모르는 것이 둘 사이에 있다', [I(A, 'x'), I('', 'x'), I(B, 'x')], two], ['태그를 모르고 주소가 다르다', [I(A, 'x'), I('', 'y')], two], ['주소가 비었다', [I(A, ''), I('', '')], two]]) assert.deepEqual(ask(idr), want, what);
  assert.deepEqual(ask([I(A, 'x'), I('', 'x', '')], {}), same, '미귀속은 그 법인 것이 있으면 견주지 않는다');
});

test('R76L-3 저장한 비밀번호를 열지 못하는 서버는 “재검증했다” 가 아니다 — 까닭을 적고, 열쇠를 고치면 다시 본다(일부 계정만 못 열어도 같다)', async () => {
  const [a, b, c, d, e] = [1, 2, 3, 4, 5].map((i) => addI(`L3${'ABCDE'[i - 1]}`, `10.85.3.${i}`)); const op = await run('l3', [a, b, c, d, e]);
  const keep = db.get('SELECT cur FROM ledger WHERE key = ? AND account = ?', b, 'root').cur; const bad = `${keep.slice(0, -6)}AAAAAA`; db.run('UPDATE ledger SET cur = ? WHERE key = ?', bad, b); assert.equal((await L.currentValue(b, 'root')).ok, false);
  db.run("INSERT INTO ledger (key, account, cur, cur_ep, phase, updated_at) SELECT key, 'svc', ?, cur_ep, phase, updated_at FROM ledger WHERE key = ?", bad, c); const acc = (await targets(op)).get(c).accounts; const two = JSON.stringify([...(typeof acc === 'string' ? JSON.parse(acc) : acc), { account: 'svc', state: 'changed' }]); db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', two, op, c);
  db.run('UPDATE ledger SET cur = NULL WHERE key = ?', d); db.run("INSERT INTO ledger (key, account, cur, cur_ep, phase, updated_at) SELECT key, 'svc', ?, cur_ep, phase, updated_at FROM ledger WHERE key = ?", bad, e); db.run('UPDATE op_targets SET accounts = ? WHERE op_id = ? AND key = ?', two, op, e); db.run("UPDATE ledger SET cur_ep = json_set(cur_ep, '$.h', '10.85.3.99') WHERE key = ? AND account = 'root'", e);
  // 열린 회차에서 사람이 눌렀다 — 회차 메모도 말한다
  const p = await R.startVerify(op, { re: true }); await p.done; assert.match(await note(op), /저장해 둔 비밀번호를 열지 못한 서버는 보지 않았습니다\(사유 칸\)/); assert.doesNotMatch(await note(op), /undefined/); await close(op); db.run('UPDATE op_targets SET rev_at = NULL WHERE op_id = ?', op); due(op); R._resetRunnerForTest();
  const x = await at(op, 0); assert.deepEqual([x.to, over(op)], [['10.85.3.1'], false]); assert.match(x.said.join(), /재검증하지 못한 서버 2대/);
  for (const k of [b, c]) { assert.match(await first(op, k), /^재검증 안 함 — 저장해 둔 비밀번호를 열지 못했습니다/); assert.equal(db.get('SELECT rev_at FROM op_targets WHERE op_id = ? AND key = ?', op, k).rev_at, null, '보지 않았는데 본 시각을 적었다'); } assert.match(await first(op, a), /^재검증 통과/);
  assert.doesNotMatch(await first(op, d) || '', /열지 못했습니다/, '값이 없는 것은 못 연 것이 아니다'); assert.match(await first(op, e), /^재검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가/, '옮겨 간 서버는 기다리지 않는다');
  db.run('UPDATE ledger SET cur = ? WHERE key IN (?, ?)', keep, b, c); fleet.set('10.85.3.3', { root: fleet.get('10.85.3.2').root, svc: fleet.get('10.85.3.2').root }); const y = await at(op, 2); assert.deepEqual([[...new Set(y.to)].sort(), over(op)], [['10.85.3.2', '10.85.3.3'], true]); assert.match(await first(op, b), /^재검증 통과/);
});

test('R76L-4 다른 회차가 바꾸는 중인 서버는 까닭을 적고 그 회차가 끝난 뒤 본다 — 사람이 눌러도 몇 대를 뺐는지 말한다', async () => {
  const [a, b] = [addI('L4A', '10.85.4.1'), addI('L4B', '10.85.4.2')]; const op = await run('l4', [a, b]); await close(op); const pw = fleet.get('10.85.4.2').root;
  hook.change = async () => { hook.login = (h) => (h === '10.85.4.2' ? 'unreachable' : null); throw new Error('끊김'); }; const op2 = await run('l4b', [b], { candidates: ['OLD-1'] }).finally(() => { hook.change = null; hook.login = null; }); assert.equal((await targets(op2)).get(b).state, 'verify-pending');
  due(op); const x = await at(op, 0); assert.deepEqual([x.to, over(op)], [['10.85.4.1'], false], '바꾸는 중인 서버를 두고 끝난 것으로 적었다'); assert.match(x.said.join(), /재검증하지 못한 서버 1대/); assert.match(await first(op, b), /^재검증 안 함 — 다른 회차\(‘[^’]+’\)가 이 서버의 비밀번호를 바꾸는 중/);
  await assert.rejects(R.startVerify(op, { re: true, keys: [b] }), /재검증할 서버가 없습니다 — 지금 재검증할 수 없는 1대/); const p = await R.startVerify(op, { re: true }); await p.done; assert.deepEqual([p.started, p.moved], [1, 1]);
  due(op); for (const h of [2, 4]) assert.deepEqual([(await at(op, h)).to, over(op)], [[], false], '볼 서버가 그것뿐이면 미룬다(이미 본 서버는 다시 보지 않는다)'); await R.resolveUnchanged(op2, b); await close(op2); fleet.set('10.85.4.2', { root: pw });
  assert.deepEqual([(await at(op, 6)).to, over(op)], [['10.85.4.2'], true]); assert.match(await first(op, b), /^재검증 통과/);
});

test('R76L-5 묶음 하나의 결과를 적는 동안에도 서버 사이에서 양보한다(등록부 파일을 서버마다 다시 쓴다 — 2,000대에서 0.4초씩 멈췄다)', { timeout: 60_000 }, async () => {
  const ks = [1, 2, 3, 4].map((i) => addI(`L5${i}`, `10.85.5.${i}`)); const now0 = performance.now.bind(performance); let far = 0; const seen = new Set(); let go = true;
  const look1 = () => { seen.add(IDR.loadRegistryShared().filter((e) => ks.includes(`idrac:${e.id}`) && e.password !== 'OLD-1').length); if (go) setImmediate(look1); };
  const op = await run('l5', ks, { between: () => { performance.now = () => now0() + (far += 1000); look1(); } }).finally(() => { go = false; performance.now = now0; }); assert.equal((await targets(op)).get(ks[3]).state, 'changed');
  assert.deepEqual([1, 2, 3].filter((n) => seen.has(n)), [1, 2, 3], '한 묶음을 한 덩어리로 적었다'); await close(op);
});

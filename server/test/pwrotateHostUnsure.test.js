// 포트를 모르는 통로(VM 게스트 · WinRM)로 바꾼 서버와 **주소만 같은** 등록 항목 — 다른 서버(포트로 갈라 쓰는 주소)의 저장 비밀번호를 잃지 않으면서, 같은 서버일 때도 공통 계정 전체가 멈추지 않게 한다.
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as K from './_pwSplitKit.js';

const KDB = await import('../src/keyvault/db.js'); const SV = await import('../src/security/secretVault.js');
const { acct, add, byRef, vm, rowsOf, ready, go, again, raw, box, poll, stopped, stateOf, detailOf, unsaved, shared, BM, SHARED, SE, C, L, U } = K;
const OWN = 'Fwd#Own-Pass-1'; const UNSURE = /같은 서버인지 확인하지 못함/;
const held = (s) => [s.hold, s.left, s.lines.length]; const noteOf = async (op, key) => U.withNotes(detailOf(op, key), (await U.unsavedOf(await K.O.opRow(op.id))).get(key));
const drop = (id) => { const d = BM.dropBmServerSplit(id, { expect: { acct: raw(id).split.acct, at: raw(id).split.at } }); assert.equal(d.ok, true, JSON.stringify(d)); };
const retype = (id, password) => assert.equal(BM.saveBmServer({ ...raw(id), split: undefined, password }).ok, true);

test('포트를 넘기는 VM — 2201(자기 비밀번호) · 2202(공통 계정)로 등록된 다른 서버의 저장 값을 VM 의 새 값으로 덮지 않는다 · 공통 계정 서버에는 줄을 두되 값은 옛 공통 비밀번호 그대로다 · 메모로 말한다', async () => {
  const acc = acct(); box.set('10.8.0.50:2201', OWN); box.set('10.8.0.50:2202', SHARED);
  const own = add(1, { host: '10.8.0.50', port: 2201, username: 'monitor', password: OWN }); const shr = byRef(2, acc, { host: '10.8.0.50', port: 2202 }); const other = byRef(3, acc, { host: '10.8.0.99' });
  const op = await ready('점프 VM', rowsOf(['vm50'], [vm(50)])); assert.equal((await shared(op)).n, 1); await go(op); const now = box.get('10.8.0.50'); assert.notEqual(now, SHARED); assert.equal(stateOf(op, 'vm:vcA:vm-50'), 'changed');
  assert.equal(raw(own).password, OWN, '자기 비밀번호는 포탈에 이력이 없다 — 덮으면 되찾을 수 없다'); assert.equal(raw(shr).split?.password, SHARED, '줄은 있고 값은 옛 공통 비밀번호다'); assert.equal(raw(shr).credRef, acc.id);
  assert.deepEqual(await poll(own, shr, other), ['전용 통과', '전용 통과', '공통 통과']); assert.equal(stopped(acc), false);
  const d = detailOf(op, 'vm:vcA:vm-50'); assert.match(d, UNSURE); assert.doesNotMatch(d, /저장 계정 갱신\(bmstor\)/); assert.ok(!d.includes('#'), '메모에 값이 없다'); assert.deepEqual(held(await unsaved(op)), [1, 0, 1], '손대지 않기로 한 자리는 ‘저장하지 못함’ 이나 ‘돌아감’ 으로 세지 않고 따로 말한다');
  assert.equal((await noteOf(op, 'vm:vcA:vm-50')).match(/같은 서버인지/g).length, 1, '바꾼 순간의 글과 지금 판정을 두 번 말하지 않는다');
  // 재검증(기본 24시간 뒤 자동)이 바꾼 순간의 메모를 지워도 까닭과 대수가 남는다 — 예전에는 여기서 사라지고 그 서버의 수집만 거부됐다
  await again(op); assert.deepEqual(held(await unsaved(op)), [1, 0, 1]); assert.match(await noteOf(op, 'vm:vcA:vm-50'), /같은 서버인지 알 수 없어/); assert.equal(raw(shr).split.password, SHARED);
  // 사람이 고친 것을 재검증이 다시 덮지 않는다(앞 판은 24시간 주기 재검증이 도로 덮었다)
  retype(own, OWN); drop(shr); assert.deepEqual((await unsaved(op)).lines, [], '공통 비밀번호로 되돌린 것은 다른 서버라는 답이다'); await again(op); assert.equal(raw(own).password, OWN); assert.equal(raw(shr).split, undefined, '공통 비밀번호가 맞는 다른 서버다'); assert.deepEqual(await poll(own, shr, other), ['전용 통과', '공통 통과', '공통 통과']); assert.equal(stopped(acc), false);
});

test('VM 자신의 SSH 포트가 22 가 아닌 같은 서버 — 거부가 이 서버에만 머문다(공통 계정은 멈추지 않는다) · 사람이 줄에 새 값을 넣어 두면 다음 회차부터는 이 서버의 값으로 따라간다', async () => {
  const acc = acct(); const a = byRef(4, acc, { host: '10.8.0.60', port: 2222 }); const b = byRef(5, acc); const op = await ready('포트가 다른 VM', rowsOf(['vm60'], [vm(60)])); await go(op); const v1 = box.get('10.8.0.60');
  assert.equal(raw(a).split?.password, SHARED); assert.deepEqual(await poll(b, a, b), ['공통 통과', '전용 거부', '공통 통과']); assert.equal(stopped(acc), false);
  assert.equal(BM.saveBmServer({ ...raw(a), password: v1 }, { toSplit: true }).ok, true); assert.equal(raw(a).split.password, v1, '전제 — 편집 창에서 넣은 비밀번호는 줄의 값이 된다'); await K.quiet(() => K.R.closeOp(op.id));
  const op2 = await ready('다음 회차', rowsOf(['vm60'], [vm(60)]), { candidates: [v1] }); await go(op2); assert.notEqual(box.get('10.8.0.60'), v1); assert.equal(raw(a).split.password, box.get('10.8.0.60'), '이 서버에만 있던 값과 같다 — 같은 서버다'); assert.deepEqual(await poll(a), ['전용 통과']);
});

test('포트를 모르는 같은 주소의 자기 비밀번호 항목 — 바꾸기 전에 통한 값과 같을 때만 새 값을 적는다 · 저장을 확인한 뒤 사람이 되돌린 값은 재검증이 덮지 않는다 · 저장하지 못한 채면 재검증이 다시 적는다', async () => {
  const same = add(6, { host: '10.8.0.61', port: 2222, username: 'monitor', password: SHARED }); const diff = add(7, { host: '10.8.0.61', port: 2223, username: 'monitor', password: OWN }); box.set('10.8.0.61:2223', OWN);
  const op = await ready('같은 값', rowsOf(['vm61'], [vm(61)])); await go(op); const now = box.get('10.8.0.61'); assert.equal(raw(same).password, now); assert.equal(raw(diff).password, OWN); assert.match(detailOf(op, 'vm:vcA:vm-61'), UNSURE); assert.deepEqual((await unsaved(op)).lines, [], '값이 바꾸기 전 값이 아닌 항목은 다른 서버의 비밀번호다 — 되풀이해 말하지 않는다');
  retype(same, SHARED); assert.deepEqual(held(await unsaved(op)), [1, 0, 1], '사람이 되돌렸거나 백업을 되돌렸다 — 덮지 않고 말한다'); await again(op); assert.equal(raw(same).password, SHARED); assert.deepEqual(held(await unsaved(op)), [1, 0, 1]); retype(same, now); assert.deepEqual((await unsaved(op)).lines, [], '직접 넣으면 사라진다');
  // 저장 실패(디스크 가득) — 저장하지 못한 것으로 세고, 재검증이 다시 적는다. 값이 다른 항목은 그때도 그대로다
  const s2 = add(8, { host: '10.8.0.62', port: 2222, username: 'monitor', password: SHARED }); const d2 = add(9, { host: '10.8.0.62', port: 2223, username: 'monitor', password: OWN }); const op2 = await ready('저장 실패', rowsOf(['vm62'], [vm(62)])); await K.fullAfterChange(() => go(op2)); assert.equal(raw(s2).password, SHARED, '전제'); assert.deepEqual([(await unsaved(op2)).again, (await unsaved(op2)).hand], [1, 0]);
  await again(op2); assert.equal(raw(s2).password, box.get('10.8.0.62')); assert.equal(raw(d2).password, OWN); assert.deepEqual((await unsaved(op2)).lines, []);
});

const REASON = (await import('../src/pwrotate/sanitize.js')).CREDSYNC_REASONS; const { isHeldCode } = await import('../src/pwrotate/sanitize.js');
test('안내대로 새 비밀번호를 직접 넣고 재검증하면 ‘저장 계정 갱신 안 함(… 직접 넣으세요)’ 이 사라진다 — 남은 자리가 있으면 지금 판정이 말하고, 로그인을 확인하지 못한 재검증은 거두지 않는다', async () => {
  const acc = acct(); const typed = (id, password) => assert.equal(BM.saveBmServer({ ...raw(id), password }, { toSplit: true }).ok, true); const key = (n) => `vm:vcA:vm-${n}`; const CLEAN = /^재검증 통과 [^·]+ · 공통 계정의 비밀번호는 그대로 두고 이 서버만의 비밀번호로 접속$/; const changedOne = async (n) => { const id = byRef(n, acc, { host: `10.8.0.${n}`, port: 2202 }); const op = await ready(`직접 넣기 ${n}`, rowsOf([`vm${n}`], [vm(n)])); await go(op); assert.match(detailOf(op, key(n)), UNSURE, '전제 — 바꾼 순간의 글'); return { op, id }; };
  // 넣었다 → 재검증이 통하면 남는 말이 없다(배포판은 통과하면 메모를 새로 쓴다)
  const a = await changedOne(70); typed(a.id, box.get('10.8.0.70')); assert.deepEqual((await unsaved(a.op)).lines, [], '전제 — 지금 판정은 할 말이 없다'); await again(a.op); assert.match(await noteOf(a.op, key(70)), CLEAN);
  // 넣지 않았다 → 지금 판정이 계속 말한다(한 번만) · 그 뒤에 넣으면 재검증을 기다리지 않고 사라진다: 바꾼 순간의 글이 되살아나지 않는다
  const b = await changedOne(71); await again(b.op); assert.deepEqual(held(await unsaved(b.op)), [1, 0, 1]); let m = await noteOf(b.op, key(71)); assert.equal(m.match(/같은 서버인지/g).length, 1); assert.match(m, /같은 서버면 새 비밀번호를 직접 넣고/); typed(b.id, box.get('10.8.0.71')); assert.match(await noteOf(b.op, key(71)), CLEAN);
  // 확인하지 못한 재검증(접속 실패)은 거두지 않는다 · 앞 판이 적은 글(괄호 안의 설명이 다르다)도 통하면 거둔다 · 까닭이 다른 글은 그대로다
  const c = await changedOne(72); typed(c.id, box.get('10.8.0.72')); K.ctl.how = () => 'down'; try { await again(c.op); } finally { K.ctl.how = () => 'ok'; } m = await noteOf(c.op, key(72)); assert.match(m, /^재검증 확인 안 됨\(monitor\)/); assert.match(m, UNSURE);
  const other = `저장 계정 갱신 안 함(gpu-guest — ${REASON['shared-cred']})`; const old = `저장 계정 갱신 안 함(bmstor — ${REASON['same-host-unsure'].split('(')[0]}(다른 판의 설명))`; K.db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', `${old} · ${other}`, c.op.id, key(72)); await again(c.op); m = await noteOf(c.op, key(72)); assert.match(m, /^재검증 통과 /); assert.doesNotMatch(m, UNSURE); assert.ok(m.endsWith(` · ${other}`), m);
  // 재검증에서 거부됐다가 ‘검증’ 으로 다시 통한 서버도 같다
  const d = await changedOne(73); const now = box.get('10.8.0.73'); typed(d.id, now); box.set('10.8.0.73', 'Hand#Set-1'); await again(d.op); assert.equal(stateOf(d.op, key(73)), 'check', '전제'); box.set('10.8.0.73', now); K.db.run('UPDATE attempts SET ts = ts - 7200000 WHERE key = ?', key(73)); await K.quiet(async () => { const v = await K.R.startVerify(d.op.id, { by: 'alice' }); await v.done; }); assert.equal(stateOf(d.op, key(73)), 'changed'); assert.match(await noteOf(d.op, key(73)), CLEAN);
  for (const [code, text] of Object.entries(REASON)) assert.equal(U.isHeldNote(`저장 계정 갱신 안 함(idrac — ${text})`), isHeldCode(code), code);
});

test('다시 저장 — 확실한 항목이 옛 값으로 돌아가 재검증이 고칠 때, 같은 옛 값을 가진 확실하지 않은 항목까지 함께 덮지 않는다', async () => {
  const acc = acct(); box.set('10.8.0.63:2202', SHARED); const w = (n, over) => add(n, { os: 'windows', username: 'monitor', password: SHARED, ...over }); const main = w(10, { host: '10.8.0.63' }); const near = w(11, { host: '10.8.0.63', port: 2202 }); void acc;
  const op = await ready('Windows', rowsOf(['s10'])); await go(op); const now = box.get('10.8.0.63'); assert.equal(raw(main).password, now); assert.equal(raw(near).password, now, '전제 — 값이 같아 함께 적혔다'); retype(near, SHARED); retype(main, SHARED);
  assert.equal((await unsaved(op)).back, 1); await again(op); assert.equal(raw(main).password, now, '번호가 가리키는 항목은 다시 적는다'); assert.equal(raw(near).password, SHARED, '사람이 다른 서버라고 고친 항목이다');
});

test('WinRM 으로 바꾸는 Windows 서버 — 같은 주소 · 다른 SSH 포트의 다른 Windows 서버를 덮지 않는다 · 포트가 같은 등록(같은 서버)은 함께 적는다', async () => {
  const acc = acct({ os: 'windows', logon: 'local' }); box.set('10.8.0.64:2201', OWN); const main = byRef(12, acc, { host: '10.8.0.64', os: 'windows' }); const twin = byRef(13, acc, { host: '10.8.0.64', os: 'windows', mounts: ['/data'] }); const own = add(14, { host: '10.8.0.64', os: 'windows', port: 2201, username: 'monitor', password: OWN }); const shr = byRef(15, acc, { host: '10.8.0.64', os: 'windows', port: 2202 });
  const op = await ready('WinRM', rowsOf(['s12'])); await go(op); const now = box.get('10.8.0.64'); assert.notEqual(now, SHARED); assert.equal(stateOf(op, `bm:${main}`), 'changed'); assert.deepEqual([raw(main).split.password, raw(twin).split.password], [now, now]); assert.equal(raw(own).password, OWN); assert.equal(raw(shr).split.password, SHARED); assert.match(detailOf(op, `bm:${main}`), UNSURE);
  drop(shr); retype(own, OWN); await again(op); assert.equal(raw(own).password, OWN); assert.equal(raw(shr).split, undefined);
});

test('법인 엣지 — 같은 규칙이다: 포트가 다른 항목은 덮지 않고 까닭을 회신한다 · 재검증도 덮지 않는다(적지 못했다고 알려 온 계정만 다시 적는다)', async () => {
  const acc = acct(); const own = add(16, { host: '10.8.0.65', port: 2201, username: 'monitor', password: OWN }); const shr = byRef(17, acc, { host: '10.8.0.65', port: 2202 }); const key = 'vm:vcA:vm-65'; const V = 'New#edge-65-abcD';
  const r = await K.edgeJob('10.8.0.65', { key, value: V, row: { channel: 'guest', port: null } }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(box.get('10.8.0.65'), V); assert.equal(raw(own).password, OWN); assert.equal(raw(shr).split?.password, SHARED); assert.equal(r.result.credsync.reasons['same-host-unsure'], 2, JSON.stringify(r.result.credsync)); assert.equal(r.result.credsync.updated, 0); assert.deepEqual(r.result.credsync.unsaved, [{ key, account: 'monitor', code: 'same-host-unsure' }], '중앙은 엣지의 등록부를 볼 수 없다 — 알린다');
  const KEY = 'k'.repeat(43); const t = { key, channel: 'guest', family: 'linux', host: '10.8.0.65', vcenterId: 'vcA' }; const verify = (over) => K.quiet(() => C.syncEdgeStored({ mode: 'verify', enabled: true, split: true, markKey: KEY, targets: [t], results: [{ key, state: 'changed', accounts: [{ account: 'monitor', state: 'changed' }] }], secrets: { [key]: { verify: [{ account: 'monitor', value: V }], over: { monitor: over } } } }));
  drop(shr); let x = await verify([L.edgeMark(KEY, SHARED), L.edgeMark(KEY, OWN)]); assert.deepEqual([x.updated, x.unsaved.map((u) => u.code)], [0, ['same-host-unsure']], '바꾸기 전의 값이 남아 있다 — 덮지 않고 알린다'); assert.equal(raw(own).password, OWN); assert.equal(raw(shr).split, undefined);
  x = await verify([L.edgeMark(KEY, OWN), '']); assert.equal(raw(own).password, V, '적지 못했다고 알려 온 계정이고 바꾸기 전의 값이다'); assert.equal(raw(shr).split, undefined); assert.equal(x.updated, 1);
  assert.equal(BM.removeBmServer(own).ok, true); const blank = add(18, { host: '10.8.0.65', port: 2203, username: 'monitor', password: '' }); x = await verify([L.edgeMark(KEY, OWN), '']); assert.deepEqual([x.updated, raw(blank).password || ''], [0, ''], '비어 있는 줄은 바꾸기 전의 값이라는 증거가 없다 — 같은 서버인지 모르는 줄에 새 값을 채우지 않는다');
  // 지금 읽지 못하는 줄(키볼트를 못 엶)도 그렇다 — 누구의 값인지 모르는 채로 덮으려 하거나 ‘저장하지 못함’ 이라고 하지 않는다
  const sealed = add(19, { host: '10.8.0.65', port: 2204, username: 'monitor', password: OWN }); const DB = path.join(K.tmp, 'keyvault.db'); const put = (b) => { KDB._resetVaultDbForTest(); for (const e of ['-wal', '-shm']) fs.rmSync(DB + e, { force: true }); /* 시나리오: 저장소 파일이 바뀐다 */ fs.writeFileSync(DB, b); SV.saveSecretsPolicy({ mode: 'plain' }); BM.listBmServersRaw(); SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); BM.listBmServersRaw(); };
  KDB._resetVaultDbForTest(); const was = fs.readFileSync(DB); await K.quiet(async () => { try { put('garbage'.repeat(3000)); assert.ok(raw(sealed).vaultIssue, '전제 — 못 읽는다'); x = await verify([L.edgeMark(KEY, OWN), '']); } finally { put(was); } }); assert.deepEqual([x.updated, x.failed, x.unsaved, raw(sealed).password], [0, 0, [], OWN]);
});

test('판정은 함수 하나(storeEntry) — 번호가 가리키는 항목 · 같은 포트 · 22 하나뿐인 주소는 확실하다 · 다른 법인의 항목은 세지 않는다', async () => {
  const sv = (id, over = {}) => ({ id, host: '10.9.0.1', port: 22, os: 'linux', vcenterId: 'vcA', ...over }); const vmRow = { key: 'vm:vcA:1', family: 'linux', channel: 'guest', host: '10.9.0.1', vcenterId: 'vcA', exec: 'local' };
  const say = (row, list, match) => { const f = SE.bmFinder(list, match)(row); return f.rest.map((x) => `${x.id}:${f.unsure(x)}`).join(' '); };
  assert.equal(say(vmRow, [sv('a')]), 'a:'); assert.equal(say(vmRow, [sv('a'), sv('b')]), 'a: b:', '같은 주소 · 같은 포트는 같은 서버다(한 서버를 두 번 등록)'); assert.equal(say(vmRow, [sv('a', { port: 2222 })]), 'a:port');
  assert.equal(say(vmRow, [sv('a'), sv('b', { port: 2222 })]), 'a:port b:port'); assert.equal(say(vmRow, [sv('a'), sv('b', { port: 2222, vcenterId: 'vcB' })]), 'a:', '사설 주소가 겹치는 다른 법인'); assert.equal(say(vmRow, [sv('a'), sv('b', { port: 2222, agent: 'edge-a' })]), 'a:port', '엣지가 수집하는 항목도 포트를 넘긴다는 증거다');
  assert.equal(say(vmRow, [sv('a', { vcenterId: '' })]), 'a:corp'); assert.equal(say(vmRow, [sv('a', { vcenterId: '', port: 2222 })]), 'a:port'); assert.equal(say({ ...vmRow, vcenterId: '' }, [sv('a')]), 'a:corp');
  const w = (id, over) => sv(id, { os: 'windows', ...over }); const winRow = { key: 'bm:m', family: 'windows', channel: 'winrm', port: 5986, host: '10.9.0.1', vcenterId: 'vcA', exec: 'local' };
  const f = SE.bmFinder([w('m', { port: 2222 }), w('a', { port: 2222 }), w('b')])(winRow); assert.deepEqual([f.main.id, f.unsure(f.main), ...f.rest.map((x) => `${x.id}:${f.unsure(x)}`)], ['m', '', 'a:', 'b:port']);
  assert.equal(say({ ...winRow, key: 'x:1' }, [w('a')]), 'a:'); assert.equal(say({ ...winRow, key: 'x:1' }, [w('a', { port: 5986 })]), 'a:', '로그인한 바로 그 포트'); assert.equal(say({ ...winRow, key: 'x:1' }, [w('a', { port: 2222 })]), 'a:port');
  assert.equal(say({ key: 'x:1', family: 'linux', channel: 'ssh', port: 2222, host: '10.9.0.1', exec: 'local' }, [sv('a', { port: 2222 }), sv('b')]), 'a:', 'SSH 는 포트까지 맞춘 항목뿐이다');
  // 확정할 때 적는 지문 — 일부러 새 값을 적지 않는 자리(hold)는 ‘아직 적지 못함’ 과 다른 꼴(`?<지문>`)로 적는다: 나중에 같은 서버인 줄 알게 되면 ‘돌아갔다’ 가 아니라 ‘적지 못했다’ 고 말할 근거다. 다른 서버의 값이면 적지 않는다
  const place = { where: 'bmstor', account: 'monitor', state: 'value', value: SHARED, loose: true, port: true, sid: '7' }; const seen = (p) => U.seenBefore({}, 'monitor', async () => [p], SHARED); assert.equal(await seen({ ...place, hold: true }), `?${await L.fingerprint(C.hadKey('7', SHARED))}`); assert.equal(await seen({ ...place, hold: true, value: 'Other#Server-1' }), ''); assert.equal(await seen(place), await L.fingerprint(SHARED));
});

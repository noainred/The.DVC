/**
 * v3.141 점검 — **새 값은 (서버, 계정) 단위**로 만든다 · 회차의 단계는 적어 둔 칸이 아니라 남은 사실에서 읽는다 · 다른 회차가 확인하지 못한 서버에는 옛 값을 넣지 않는다.
 *   고치기 전 재현: 서버에 예정 값이 하나라도 있으면 '이미 만들었다' 고 보아, 정책이 거절한 값 · 로그인 계정이 달라진 서버의 새 계정에 값을 만들 길이 없었다(단계마다 plan-missing 만 되풀이).
 *   값을 다 적은 뒤 회차 칸 한 줄을 못 쓰면 '이미 만들었습니다' 와 '새 값을 먼저 만드세요' 가 함께 나와 회차를 닫는 것 말고는 길이 없었다.
 * 서버 · 엣지는 전부 가짜다(실제 접속 없음).
 */
import './_isolateConfig.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('j');
const { O, R, L, db, C, HOUR, tmp, lin, win, put, reset, mk, row, st, pre, led, val, age, precheck, plan, wave } = B;
const ROOT_LOGIN = { accounts: { linuxLogin: ['root'] } };
const ADMIN_LOGIN = { accounts: { linuxLogin: ['admin', 'root'] } };
const ROOT_THEN_ADMIN = { accounts: { linuxLogin: ['root', 'admin'] } };
const both = (o = {}) => ({ acc: { root: C[0], admin: C[0] }, sudo: 'ok', ...o });
const planned = (id, key) => db.all('SELECT account, phase FROM ledger WHERE key = ? AND plan_op = ? AND plan IS NOT NULL ORDER BY account', key, id).map((r) => `${r.account}:${r.phase}`);
const names = (id, t) => JSON.parse(row(id, t.key).accounts).map((a) => (typeof a === 'string' ? a : a.account));
const waiting = async (id) => (await O.opView(id)).waiting;

after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

test('① 정책이 거절한 무작위 값 — 다시 대기로 돌리면 그 계정의 값만 거두고, 새로 만들어 바꾼다', async () => {
  await reset();
  const a = lin('j-a'); const b = lin('j-b');
  // a 는 root 만, b 는 admin 만 거절한다(로그인 계정은 마지막에 바꾼다 — b 의 root 는 이미 바뀌었다)
  const sa = put(a, both({ change: (p) => (p.account === 'root' ? 'policy' : 'ok') })); const sb = put(b, both({ change: (p) => (p.account === 'admin' ? 'policy' : 'ok') }));
  const o = await mk('j1', [a, b], ADMIN_LOGIN); await precheck(o.id); await plan(o.id); await wave(o.id);
  assert.deepEqual([st(o.id, a), st(o.id, b)], [['failed', 'policy-reject'], ['failed', 'policy-reject']]);
  assert.deepEqual([planned(o.id, a.key), planned(o.id, b.key)], [['admin:planned', 'root:planned'], ['admin:planned']], '바뀐 계정의 예정 값만 원장으로 올라갔다');
  const adminOfA = await val(a.key, 'admin', 'plan');
  assert.deepEqual(await R.retryTargets(o.id, [a.key, b.key]), { reset: 2, skipped: 0, renew: 2, held: 0 });
  assert.deepEqual([planned(o.id, a.key), planned(o.id, b.key)], [['admin:planned'], []], '거절된 계정의 값만 거뒀다');
  assert.deepEqual(await waiting(o.id), { precheck: 0, plan: 2, ready: 0 }, '새 값이 빠진 서버는 ‘시작할 수 있음’ 이 아니다');
  await assert.rejects(wave(o.id, { ackAttention: true }), (e) => e.status === 400 && /넣을 서버가 없습니다/.test(e.message));
  sa.change = 'ok'; sb.change = 'ok';
  const p = await plan(o.id); assert.deepEqual([p.servers, p.values], [2, 2], '빠진 계정만 만든다');
  assert.equal(await val(a.key, 'admin', 'plan'), adminOfA, '남아 있던 값은 그대로 쓴다');
  assert.deepEqual(await waiting(o.id), { precheck: 0, plan: 0, ready: 2 });
  await wave(o.id, { ackAttention: true });
  assert.deepEqual([st(o.id, a)[0], st(o.id, b)[0]], ['changed', 'changed']);
  for (const [t, s] of [[a, sa], [b, sb]]) for (const n of ['root', 'admin']) assert.equal(await val(t.key, n, 'cur'), s.acc[n], `${t.name} ${n}: 원장과 서버가 같다`);
  assert.equal(led(b.key, 'root').campaign, 'j1');
});

test('② 같은 값이 다시 만들어지는 방식(단일 · 씨앗)은 거절된 값을 거두지 않는다 — 대상 메모가 다른 길을 알린다', async () => {
  for (const [method, extra, secret] of [['single', { singleScope: 'all' }, { single: { values: { '*': 'Single#Value-0123' } } }], ['derive', {}, { seed: 'seed-0123456789-abcdef' }]]) {
    await reset(); const a = lin(`j-s-${method}`); const s = put(a, both({ change: 'policy' }));
    const o = await mk(`j2-${method}`, [a], { ...ROOT_LOGIN, method, ...extra }); await precheck(o.id); await plan(o.id, secret); await wave(o.id);
    assert.deepEqual(st(o.id, a), ['failed', 'policy-reject'], method); assert.match(row(o.id, a.key).detail, /다시 만들어도 같은 값입니다/, method);
    assert.deepEqual(await R.retryTargets(o.id, [a.key]), { reset: 1, skipped: 0, renew: 0, held: 0 }, method); assert.deepEqual(planned(o.id, a.key), ['root:planned'], '값은 그대로다 — 서버 정책을 고친 뒤 이어 한다');
    s.change = 'ok'; await wave(o.id, { ackAttention: true }); assert.deepEqual([st(o.id, a)[0], await val(a.key, 'root', 'cur')], ['changed', s.acc.root], method);
    assert.equal(row(o.id, a.key).detail || '', '', '바뀌면 메모를 거둔다');
  }
  // 무작위 방식의 메모에는 그 안내가 없다
  await reset(); const r = lin('j-s-random'); put(r, both({ change: 'policy' })); const o = await mk('j2-random', [r], ROOT_LOGIN); await precheck(o.id); await plan(o.id); await wave(o.id);
  assert.equal(/다시 만들어도 같은 값/.test(row(o.id, r.key).detail || ''), false);
  // 정책이 아닌 까닭(명령 오류)으로 끝난 단일 방식 서버에도 없다 — 서버의 정책을 고치라는 안내가 엉뚱하다
  await reset(); const e = lin('j-s-err'); put(e, both({ change: 'error' })); const o2 = await mk('j2-err', [e], { ...ROOT_LOGIN, method: 'single', singleScope: 'all' }); await precheck(o2.id); await plan(o2.id, { single: { values: { '*': 'Single#Value-0123' } } }); await wave(o2.id);
  assert.deepEqual([st(o2.id, e), row(o2.id, e.key).detail || ''], [['failed', 'change-error'], '']);
});

test('③ 정책 말고 다른 까닭(명령 오류 · 닿지 못함)으로 끝난 서버의 값은 거두지 않는다 — 같은 값으로 이어 한다', async () => {
  await reset(); const a = lin('j-e'); const s = put(a, both({ change: 'error' }));
  const o = await mk('j3', [a], ROOT_LOGIN); await precheck(o.id); await plan(o.id); const v = await val(a.key, 'root', 'plan'); await wave(o.id);
  assert.deepEqual(st(o.id, a), ['failed', 'change-error']);
  assert.deepEqual(await R.retryTargets(o.id, [a.key]), { reset: 1, skipped: 0, renew: 0, held: 0 }); assert.equal(await val(a.key, 'root', 'plan'), v);
  s.change = 'ok'; await wave(o.id, { ackAttention: true }); assert.deepEqual([st(o.id, a)[0], s.acc.root], ['changed', v]);
});

test('④ 점검을 다시 해 로그인 계정이 달라지면 그 계정의 값만 더 만든다 — 앞서 만든 값은 그대로', async () => {
  await reset(); const a = lin('j-l'); const s = put(a, both());
  const o = await mk('j4', [a], ADMIN_LOGIN); await precheck(o.id); assert.equal(row(o.id, a.key).login_account, 'admin'); await plan(o.id);
  const rootV = await val(a.key, 'root', 'plan');
  // 누군가 admin 의 직접 로그인을 막았다 → 한 번의 점검으로 root 로 들어간다(앞서 맞은 조합을 먼저 넣고, 막히면 이어서)
  s.noDirect = ['admin']; s.log = []; await precheck(o.id, { all: true }); assert.deepEqual(s.log, ['guest:admin/1', 'guest:root/1']);
  assert.equal(row(o.id, a.key).login_account, 'root'); assert.deepEqual(names(o.id, a), ['root']); assert.deepEqual(await waiting(o.id), { precheck: 0, plan: 0, ready: 1 });
  assert.equal(await val(a.key, 'root', 'plan'), rootV);
  await wave(o.id); assert.equal(st(o.id, a)[0], 'changed'); assert.deepEqual([s.acc.root, s.acc.admin], [await val(a.key, 'root', 'cur'), await val(a.key, 'admin', 'cur')], '앞서 값을 만든 admin 도 함께 바꾼다');
  // 처음 점검에서 root 로 들어간 서버가 나중에 admin 으로만 들어가면 admin 의 값이 없다
  const b = lin('j-m'); const sb = put(b, both()); const o2 = await mk('j4b', [b], ROOT_THEN_ADMIN); await precheck(o2.id); await plan(o2.id); assert.deepEqual(planned(o2.id, b.key), ['root:planned']);
  sb.noDirect = ['root']; age(HOUR); await precheck(o2.id, { all: true });
  assert.deepEqual([names(o2.id, b), await waiting(o2.id)], [['root', 'admin'], { precheck: 0, plan: 1, ready: 0 }]);
  const p = await plan(o2.id); assert.deepEqual([p.servers, p.values], [1, 1]); assert.deepEqual(planned(o2.id, b.key), ['admin:planned', 'root:planned']);
  await wave(o2.id); assert.equal(st(o2.id, b)[0], 'changed'); assert.deepEqual([sb.acc.root, sb.acc.admin], [await val(b.key, 'root', 'cur'), await val(b.key, 'admin', 'cur')]);
});

test('⑤ 변경할 때 바꿀 계정이 늘었으면(그 사이 만들어진 추가 계정) 아무것도 바꾸지 않고, 그 계정을 적어 다음에 새 값을 만들 수 있게 한다', async () => {
  await reset(); const a = lin('j-c'); const s = put(a, both());
  const o = await mk('j5', [a], { accounts: { linuxLogin: ['admin'], extra: ['svc'] } }); await precheck(o.id); await plan(o.id); assert.deepEqual(planned(o.id, a.key), ['admin:planned', 'root:planned'], '점검 때 svc 는 없는 계정이었다');
  s.acc.svc = 'Svc#Initial-01';
  await wave(o.id); assert.deepEqual(st(o.id, a), ['failed', 'plan-missing']); assert.deepEqual([s.acc.root, s.acc.admin, s.changed ?? []], [C[0], C[0], []], '하나도 바꾸지 않았다');
  assert.deepEqual(names(o.id, a).sort(), ['admin', 'root', 'svc'], '바꾸려던 계정이 목록에 남는다');
  assert.deepEqual(await R.retryTargets(o.id, [a.key]), { reset: 1, skipped: 0, renew: 0, held: 0 }); assert.deepEqual(await waiting(o.id), { precheck: 0, plan: 1, ready: 0 });
  const p = await plan(o.id); assert.equal(p.values, 1); await wave(o.id, { ackAttention: true });
  assert.equal(st(o.id, a)[0], 'changed'); for (const n of ['root', 'admin', 'svc']) assert.equal(await val(a.key, n, 'cur'), s.acc[n], n);
});

test('⑥ 다시 하는 점검의 시도 — 맞던 조합 → 다른 계정부터 돌아가며, 상한 안에서만 · 변경은 맞던 조합 하나만', () => {
  const values = [{ account: null, fp: 'f1', value: 'v1' }, { account: null, fp: 'f2', value: 'v2' }, { account: null, fp: 'f3', value: 'v3' }];
  const st0 = (o = {}) => ({ rejectsByAccount: new Map(), rejectsTotal: 0, rejected: new Set(), ...o });
  const go = (o) => { const r = O.pickTries({ accounts: ['admin', 'root'], values, st: st0(), limit: { perAccount: 2, perTarget: 3 }, combo: { a: 'admin', fp: 'f2' }, ...o }); return [r.tries.map((t) => `${t.account}/${t.fp}`).join(' '), r.budgetHit]; };
  assert.deepEqual(go({}), ['admin/f2', false], '기본(변경)은 그 조합 하나');
  assert.deepEqual(go({ comboOnly: false }), ['admin/f2 root/f1 admin/f1', true]);
  assert.deepEqual(go({ comboOnly: false, limit: { perAccount: 1, perTarget: 5 } }), ['admin/f2 root/f1', true], '먼저 넣은 조합도 그 계정의 상한에 센다');
  assert.deepEqual(go({ comboOnly: false, limit: { perAccount: 3, perTarget: 1 } }), ['admin/f2', true], '서버당 상한에도 센다');
  assert.deepEqual(go({ comboOnly: false, limit: { perAccount: 9, perTarget: 9 } }), ['admin/f2 root/f1 admin/f1 root/f2 admin/f3 root/f3', false], '같은 조합을 두 번 넣지 않는다');
  assert.deepEqual(go({ comboOnly: false, combo: null, limit: { perAccount: 1, perTarget: 5 } }), ['admin/f1 root/f1', true]);
  // 그 조합의 거부 기록이 있으면(이미 막혔다) 다시 넣지 않는다 · 보류가 상한에 닿았으면 다른 후보도 대신 넣지 않는다
  assert.deepEqual(go({ comboOnly: false, st: st0({ rejected: new Set(['admin\nf2']), rejectsByAccount: new Map([['admin', 1]]), rejectsTotal: 1 }) }), ['admin/f1 root/f1', true]);
  assert.deepEqual(go({ comboOnly: false, st: st0({ holdsByAccount: new Map([['admin', 2]]), holdsTotal: 2 }) }), ['', true]);
  // Windows 는 이름의 대소문자를 가리지 않는다
  assert.deepEqual(go({ comboOnly: false, family: 'windows', accounts: ['Administrator', 'ops'], combo: { a: 'administrator', fp: 'f1' }, limit: { perAccount: 2, perTarget: 9 } }), ['administrator/f1 ops/f1 Administrator/f2 ops/f2', true]);
});

test('⑦ 회차 칸을 쓰지 못해도 막다른 길이 되지 않는다 — 단계는 남은 값에서 읽고, 지문은 값보다 먼저 적는다', async () => {
  await reset(); const list = ['a', 'b', 'c'].map((x) => lin(`j-f-${x}`)); for (const t of list) put(t, both());
  // ㉠ 값을 다 적은 뒤에 회차 칸을 쓰지 못한 것(예전 순서의 흔적 — 칸이 옛 단계로 남았다)
  const o = await mk('j7', list, ROOT_LOGIN); await precheck(o.id); await plan(o.id); db.run("UPDATE ops SET phase = 'prechecked' WHERE id = ?", o.id);
  assert.equal((await O.opView(o.id)).phase, 'planned', '적어 둔 칸이 아니라 남은 값에서 읽는다'); await wave(o.id); assert.deepEqual(list.map((t) => st(o.id, t)[0]), ['changed', 'changed', 'changed']);
  // ㉡ 회차 칸을 쓰는 데서 실패하면 값은 하나도 적히지 않는다 → 그대로 다시 만든다(다른 비밀 문구여도 된다 — 아직 아무 값도 그 문구로 만들지 않았다)
  await reset(); const rows = ['d', 'e'].map((x) => lin(`j-f-${x}`)); for (const t of rows) put(t, both());
  const o2 = await mk('j7b', rows, { ...ROOT_LOGIN, method: 'derive' }); await precheck(o2.id);
  db.conn.exec(`CREATE TRIGGER j_ops BEFORE UPDATE ON ops WHEN NEW.id = '${o2.id}' BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  try { await assert.rejects(plan(o2.id, { seed: 'seed-one-0123456789' }), /disk full/); } finally { db.conn.exec('DROP TRIGGER j_ops'); }
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', o2.id).n, 0); assert.deepEqual(await waiting(o2.id), { precheck: 0, plan: 2, ready: 0 }); assert.equal((await O.opView(o2.id)).phase, 'prechecked');
  // ㉢ 지문만 적히고 값 기록이 실패했다 → 다른 씨앗도 받는다(그 지문은 아무 값도 묶지 않는다) · 값이 하나라도 생긴 뒤에는 같은 씨앗만
  db.conn.exec("CREATE TRIGGER j_led BEFORE INSERT ON ledger WHEN NEW.phase = 'planned' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try { await assert.rejects(plan(o2.id, { seed: 'seed-one-0123456789' }), /disk full/); } finally { db.conn.exec('DROP TRIGGER j_led'); }
  assert.ok((await O.opRow(o2.id)).cfg.secretFp, '지문은 값보다 먼저 적힌다'); assert.equal((await O.opView(o2.id)).cfg.hasSecretFp, false, '값이 없으면 ‘이미 정해졌다’ 고 하지 않는다');
  const p = await plan(o2.id, { seed: 'seed-two-0123456789' }); assert.equal(p.values, 2); assert.equal((await O.opView(o2.id)).cfg.hasSecretFp, true);
  db.run('DELETE FROM ledger WHERE key = ? AND plan_op = ?', rows[1].key, o2.id);   // 한 대의 값만 없는 상태에서 다른 씨앗을 넣으면 거절한다(서버마다 규칙이 갈린다)
  await assert.rejects(plan(o2.id, { seed: 'seed-one-0123456789' }), (e) => e.status === 400 && /처음 넣은 값과 다릅니다/.test(e.message));
  assert.equal((await plan(o2.id, { seed: 'seed-two-0123456789' })).values, 1); await wave(o2.id); assert.deepEqual(rows.map((t) => st(o2.id, t)[0]), ['changed', 'changed']);
});

test('⑧ 단일 방식 — 범위마다의 지문도 값이 있을 때만 묶는다', async () => {
  await reset(); const a = lin('j-g-a'); put(a, both()); const o = await mk('j8', [a], { ...ROOT_LOGIN, method: 'single', singleScope: 'all' }); await precheck(o.id);
  const one = { single: { values: { '*': 'Single#Value-0001' } } }; const two = { single: { values: { '*': 'Single#Value-0002' } } };
  db.conn.exec("CREATE TRIGGER j_led2 BEFORE INSERT ON ledger WHEN NEW.phase = 'planned' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try { await assert.rejects(plan(o.id, one), /disk full/); } finally { db.conn.exec('DROP TRIGGER j_led2'); }
  assert.equal((await plan(o.id, two)).values, 1, '앞서 적힌 지문은 아무 값도 묶지 않는다'); assert.equal(await val(a.key, 'root', 'plan'), 'Single#Value-0002');
  db.run('DELETE FROM ledger WHERE key = ?', a.key); await assert.rejects(plan(o.id, one), (e) => e.status === 400 && /같은 범위에 처음 넣은 값과 다릅니다/.test(e.message));
});

test('⑨ 대기 서버의 할 일 — 점검 전 · 새 값 없음 · 시작할 수 있음의 합이 대기 수다 · 도는 동안은 세지 않는다', async () => {
  await reset({ waves: [50, 100] }); const rows = ['a', 'b', 'c', 'd'].map((x) => lin(`j-w-${x}`)); const sv = rows.map((t) => put(t, both()));
  const o = await mk('j9', rows, { ...ROOT_LOGIN, pilotCount: 1 }); const v = async () => { const w = await O.opView(o.id); return [w.waiting, w.summary.by.pending || 0, w.phase]; };
  assert.deepEqual(await v(), [{ precheck: 4, plan: 0, ready: 0 }, 4, 'created']);
  await precheck(o.id, { keys: [rows[0].key, rows[1].key] }); assert.deepEqual(await v(), [{ precheck: 2, plan: 2, ready: 0 }, 4, 'prechecked']);
  await plan(o.id); assert.deepEqual(await v(), [{ precheck: 2, plan: 0, ready: 2 }, 4, 'planned']);
  sv[2].acc.root = 'x'; sv[2].acc.admin = 'x'; await precheck(o.id); assert.deepEqual(await v(), [{ precheck: 0, plan: 1, ready: 2 }, 3, 'planned'], '점검에서 걸린 서버는 대기가 아니다');
  const r = await R.startWave(o.id, { by: 'alice' }); assert.equal((await O.opView(o.id)).waiting, null, '도는 동안은 세지 않는다(단추가 전부 잠겨 있다)'); await r.done;
  assert.deepEqual(await v(), [{ precheck: 0, plan: 1, ready: 1 }, 2, 'wave']);
  // 앞서 센 것을 다시 쓰는 것은 아무것도 쓰지 않았을 때뿐이다
  db.run('UPDATE ledger SET plan = NULL WHERE plan_op = ?', o.id); assert.deepEqual((await O.opView(o.id)).waiting, { precheck: 0, plan: 2, ready: 0 });
});

test('⑩ 멈춘 단계의 서버에 새 값이 빠진 계정이 생기면 이어 하지 않고 단계에서 뺀다 — 나머지는 이어 하고, 새 값을 만들면 다시 뽑힌다', async () => {
  await reset(); const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((x) => lin(`j-r-${x}`)); const sa = put(a, both()); const sb = put(b, both()); const sc = put(c, both()); put(d, both());
  const o = await mk('j10', [a, b, c, d], ROOT_THEN_ADMIN); await precheck(o.id); await plan(o.id); assert.deepEqual([planned(o.id, a.key), planned(o.id, b.key)], [['root:planned'], ['root:planned']]);
  db.run("UPDATE op_targets SET wave = 0, pilot = 1 WHERE op_id = ? AND key != ?", o.id, d.key); await O.setOp(o.id, { status: 'paused', phase: 'wave', wave: 0 });   // 넣기만 하고 멈췄다(보낸 적 없음)
  sb.noDirect = ['root']; sc.down = true; age(HOUR); await precheck(o.id, { keys: [b.key, c.key], all: true }); assert.deepEqual([row(o.id, b.key).login_account, pre(o.id, c)[0]], ['admin', 'unreachable']);
  const pv = await R.previewWave(o.id); assert.deepEqual([pv.resume, pv.rows.map((t) => t.key), pv.elsewhere], [true, [a.key], 0]);
  await wave(o.id); assert.deepEqual([st(o.id, a)[0], st(o.id, b)[0], sb.acc.root], ['changed', 'pending', C[0]], '새 값이 빠진 서버에는 아무것도 보내지 않았다');
  assert.deepEqual([st(o.id, c), sc.changed ?? []], [['pending', ''], []], '다시 한 점검에서 걸린 서버도 이어 하지 않는다');
  assert.deepEqual(await waiting(o.id), { precheck: 0, plan: 1, ready: 1 });
  const next = await R.previewWave(o.id); assert.deepEqual([next.resume, next.wave, next.rows.map((t) => t.key), next.elsewhere], [false, 1, [d.key], 0], '남은 서버의 다음 단계로 간다 — 다른 법인에 멈춘 서버로 세지 않는다');
  await wave(o.id); assert.deepEqual([st(o.id, d)[0], ...[b, c].map((t) => [row(o.id, t.key).wave, row(o.id, t.key).pilot, st(o.id, t)[0]].join())], ['changed', '-1,0,pending', '-1,0,pending'], '단계에서 뺐다');
  await assert.rejects(wave(o.id), (e) => e.status === 400 && /넣을 서버가 없습니다/.test(e.message));
  await plan(o.id); await wave(o.id); assert.equal(st(o.id, b)[0], 'changed');
  sc.down = false; await precheck(o.id); await wave(o.id); assert.equal(st(o.id, c)[0], 'changed', '풀리면 다시 뽑힌다'); assert.deepEqual([sb.acc.root, sb.acc.admin, sa.acc.root], [await val(b.key, 'root', 'cur'), await val(b.key, 'admin', 'cur'), await val(a.key, 'root', 'cur')]);
});

test('⑪ 다른 회차(닫힌 것도)가 보낸 새 값이 확인되지 않은 서버 — 점검이 접속하지 않고 그 회차 이름을 알린다 · 정리되면 다시 점검해 이어 간다', async () => {
  await reset(); const [a, b] = ['a', 'b'].map((x) => lin(`j-h-${x}`)); const sb = put(b, both()); const sa = put(a, both());
  sa.change = () => { sa.down = true; return 'lost'; };   // 바뀌었는데 답을 받지 못했고, 그 뒤로 닿지 않는다
  const old = await O.createOp({ campaign: 'j11-old', title: '지난달 회차', kind: 'os', method: 'random', candidates: C, pilotCount: 5, ...ROOT_LOGIN }, { by: 'alice', _targets: { rows: [a] } });
  await precheck(old.id); await plan(old.id); await wave(old.id); sa.down = false;
  assert.deepEqual([st(old.id, a)[0], planned(old.id, a.key)], ['sent', ['root:sent']]);
  await R.closeOp(old.id);
  sa.log = []; sb.log = [];
  const o = await mk('j11-new', [a, b], ROOT_LOGIN); assert.equal(st(o.id, a)[0], 'pending', '닫힌 회차라 만들 때는 잡지 않는다');
  await precheck(o.id);
  assert.deepEqual([sa.log, pre(o.id, a), pre(o.id, b)[0]], [[], ['excluded', 'in-other-op'], 'pending'], '접속 0회 — 옛 값을 넣어 거부를 만들지 않는다');
  assert.match(row(o.id, a.key).detail, /^다른 회차\(지난달 회차\)가 이 서버에 보낸 새 값이 아직 확인되지 않았습니다/); assert.equal((row(o.id, b.key).detail || ''), '');
  assert.equal(st(o.id, a)[0], 'pending', '이 회차에서 다시 점검할 수 있다'); assert.equal(db.get('SELECT COUNT(*) AS n FROM attempts WHERE op_id = ?', o.id).n, 1, 'b 의 로그인 하나뿐');
  // 그 회차에서 확인하면 풀린다
  sa.change = 'ok'; const r = await R.startVerify(old.id); await r.done; assert.equal(st(old.id, a)[0], 'changed');
  await precheck(o.id); assert.deepEqual([pre(o.id, a)[0], row(o.id, a.key).detail || ''], ['pending', ''], '메모를 거둔다');
  const p = await plan(o.id); assert.equal(p.values, 2); await wave(o.id); assert.deepEqual([st(o.id, a)[0], st(o.id, b)[0]], ['changed', 'changed']); assert.equal(await val(a.key, 'root', 'cur'), sa.acc.root);
});

test('⑫ 점검 뒤에 다른 회차의 확인되지 않은 값이 드러나면 새 값을 만들지 않고 까닭을 적는다 — 풀리면 다시 대기로 돌려 이어 간다', async () => {
  await reset(); const a = lin('j-k-a'); const b = lin('j-k-b'); put(a, both()); put(b, both());
  const o = await mk('j12', [a, b], ROOT_LOGIN); await precheck(o.id);
  db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, plan, plan_op, phase, campaign, updated_at) VALUES (?, 'root', 'x', '', 'vc1', 'vm-linux', 'sealed', 'gone-op', 'sent', 'other', 1)", a.key);
  const p = await plan(o.id); assert.deepEqual([p.servers, p.excluded], [1, 1]); assert.deepEqual(st(o.id, a), ['excluded', 'in-other-op']); assert.match(row(o.id, a.key).detail, /^다른 회차\(이름 모름\)/, '회차 줄이 지워졌어도 막는다');
  db.run("DELETE FROM ledger WHERE plan_op = 'gone-op'"); assert.deepEqual(await R.retryTargets(o.id, [a.key]), { reset: 1, skipped: 0, renew: 0, held: 0, recheck: 1 });
  await precheck(o.id); assert.deepEqual([pre(o.id, a)[0], row(o.id, a.key).detail || ''], ['pending', '']); assert.equal((await plan(o.id)).values, 1);
});

test('⑬ 열린 회차에 든 서버를 또 고르면 어느 회차인지 적는다 · 회차 목록은 열린 회차 · 값이 남은 회차를 아무리 오래돼도 빼지 않는다', async () => {
  await reset(); const a = lin('j-m-a'); put(a, both()); const first = await mk('j13-first', [a], ROOT_LOGIN);
  const second = await mk('j13-second', [a], ROOT_LOGIN); assert.deepEqual(st(second.id, a), ['excluded', 'in-other-op']); assert.match(row(second.id, a.key).detail, /열린 회차 ‘j13-first’ 에 들어 있습니다/);
  const left = await mk('j13-left', [lin('j-m-b')], ROOT_LOGIN); await R.closeOp(left.id, { cancel: true });
  db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, plan, plan_op, phase, campaign, updated_at) VALUES ('vm:vc1:j-m-z', 'root', 'x', '', 'vc1', 'vm-linux', 'sealed', ?, 'sent', 'other', 1)", left.id);
  const old = await mk('j13-old', [lin('j-m-c')], ROOT_LOGIN); await R.closeOp(old.id, { cancel: true });
  for (const [i, x] of [first, left, old].entries()) db.run('UPDATE ops SET created_at = ? WHERE id = ?', 1000 + i, x.id);
  const list = (await O.listOps({ limit: 1 })).map((x) => x.id);
  assert.ok(list.includes(first.id), '열린 회차 — 서버를 잡고 있다'); assert.ok(list.includes(left.id), '확인되지 않은 값이 남은 회차'); assert.equal(list.includes(old.id), false, '끝난 옛 회차는 상한 밖');
  assert.equal(list[list.length - 1], first.id, '최근 것부터');
});

test('⑭ 준비 판정(단위) — Windows 이름은 대소문자를 가리지 않는다 · 계정 목록 글자가 같아도 종류마다 따로 본다 · 보낸 값은 거두지 않는다 · 다른 회차가 만들기만 한 값은 잡은 것이 아니다', async () => {
  await reset(); const op = { id: 'unit-op', campaign: 'unit' };
  const put1 = (key, account, kind, phase = 'planned', planOp = op.id) => db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, plan, plan_op, phase, campaign, updated_at) VALUES (?, ?, 'x', '', 'vc1', ?, 'sealed', ?, ?, 'unit', 1)", key, account, kind, planOp, phase);
  put1('u:lin', 'Admin', 'vm-linux'); put1('u:win', 'Admin', 'vm-windows'); put1('u:lin2', 'admin', 'bm-linux');
  const gap = O.planGaps(db, op); const of = (key, kind) => { const g = gap({ key, kind, accounts: '["admin"]' }); return `${g.state}:${g.missing.join()}`; };
  assert.deepEqual([of('u:lin', 'vm-linux'), of('u:win', 'vm-windows'), of('u:lin2', 'bm-linux'), of('u:none', 'bm-windows')], ['plan:admin', 'ready:', 'ready:', 'plan:admin']);
  // 같은 글자의 계정 목록이라도 종류마다 이름을 견주는 법이 다르다 — 앞서 본 Linux 서버의 풀이를 Windows 서버에 다시 쓰지 않는다
  const g2 = O.planGaps(db, op); assert.deepEqual([g2({ key: 'u:lin2', kind: 'bm-linux', accounts: '["ADMIN"]' }).state, g2({ key: 'u:win', kind: 'vm-windows', accounts: '["ADMIN"]' }).state], ['plan', 'ready']);
  assert.deepEqual([gap({ key: 'u:lin2', kind: 'bm-linux', accounts: '[]' }).state, gap({ key: 'u:none', kind: 'bm-linux', accounts: '깨진 글자' }).state], ['ready', 'plan'], '계정을 모르는 서버를 ‘끝났다’ 고 하지 않는다');
  const held = (id) => [...O.heldByOther(db, id).keys()].filter((k) => k.startsWith('u:')).sort();
  assert.deepEqual([held('unit-op'), held('other')], [[], []], '제 회차의 것도 · 만들기만 한 것도 아니다');
  db.run("UPDATE ledger SET phase = 'sent' WHERE key = 'u:lin'"); db.run("UPDATE ledger SET phase = 'check' WHERE key = 'u:win'");
  assert.deepEqual([held('other'), held('unit-op')], [['u:lin', 'u:win'], []]); assert.deepEqual([held('unit-op').length, O.heldByOther(db, 'unit-op', 'u:lin').size, O.heldByOther(db, 'other', 'u:lin').size, O.heldByOther(db, 'other', 'u:lin2').size], [0, 0, 1, 0]);
  const drop = (key, account) => db.tx(() => L.dropPlannedSync(db, op.id, key, account)); const has = (key) => !!db.get('SELECT 1 AS x FROM ledger WHERE key = ? AND plan IS NOT NULL', key);
  assert.deepEqual([drop('u:lin', 'Admin'), has('u:lin')], [false, true], '서버에 보낸 값은 살아 있을 수 있다'); assert.deepEqual([drop('u:lin2', 'admin'), has('u:lin2')], [true, false]); assert.equal(drop('u:lin2', 'admin'), false);
  db.run("DELETE FROM ledger WHERE key LIKE 'u:%'"); db.run("DELETE FROM ledger_hist WHERE key LIKE 'u:%'");
});

test('⑮ 같은 작전의 다른 회차가 그사이 끝낸 서버 — 단계에 넣지 않고(새 값 없음으로 센다), 새 값을 만들 때 건너뜀으로 닫는다', async () => {
  await reset(); const [a, b] = ['a', 'b'].map((x) => lin(`j-n-${x}`)); const sb = put(b, both()); put(a, both());
  const o = await mk('j15', [a, b], ROOT_LOGIN); await precheck(o.id, { keys: [a.key] }); await plan(o.id); await precheck(o.id);
  db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, cur, phase, campaign, changed_at, verified_at, updated_at) VALUES (?, 'root', 'x', '', 'vc1', 'vm-linux', 'sealed', 'verified', 'j15', 1, 1, 1)", b.key);
  assert.deepEqual((await R.previewWave(o.id)).rows.map((t) => t.key), [a.key]); assert.deepEqual(await waiting(o.id), { precheck: 0, plan: 1, ready: 1 });
  assert.deepEqual([(await plan(o.id)).skipped, st(o.id, b)[0]], [1, 'skipped']); await wave(o.id); assert.deepEqual([st(o.id, a)[0], sb.changed ?? []], ['changed', []]);
  await assert.rejects(plan(o.id), (e) => e.status === 400);
  // 두 회차를 번갈아 물어도 각자의 수다(쓴 것이 없으면 앞서 센 것을 다시 쓴다)
  const o2 = await mk('j15b', [lin('j-n-c'), lin('j-n-d')], ROOT_LOGIN); await waiting(o.id); await waiting(o2.id);
  assert.deepEqual([await waiting(o.id), await waiting(o2.id), await waiting(o.id)], [{ precheck: 0, plan: 0, ready: 0 }, { precheck: 2, plan: 0, ready: 0 }, { precheck: 0, plan: 0, ready: 0 }]);
});

test('⑯ 순서를 건너뛰면 다음에 할 일을 말한다 — 점검 전의 새 값 만들기 · 새 값 전의 시작은 409', async () => {
  await reset(); const a = lin('j-q-a'); put(a, both()); const o = await mk('j16', [a], ROOT_LOGIN);
  await assert.rejects(plan(o.id), (e) => e.status === 409 && /사전 점검을 먼저/.test(e.message)); await assert.rejects(wave(o.id), (e) => e.status === 409 && /새 값을 먼저/.test(e.message));
  await precheck(o.id); await assert.rejects(wave(o.id), (e) => e.status === 409 && /새 값을 먼저/.test(e.message));
});

test('⑰ 지금 값과 같아 새 값을 만들지 못했을 때 ‘이 회차의 문구 · 값은 바꿀 수 없다’ 는 표지는 이미 만든 값이 있을 때만 붙는다', async () => {
  const rule = { tokens: [{ type: 'host', from: 'tail', n: 3, case: 'keep' }, { type: 'fixed', text: '#' }, { type: 'secret' }] };
  for (const [method, extra, one, scope] of [['compose', { rule }, { secret: 'Blue!river7-long' }, ''], ['single', { singleScope: 'all' }, { single: { values: { '*': 'Single#Value-0001' } } }, '*']]) {
    await reset(); const a = lin(`j-t-${method}-a`); const sa = put(a, both()); const opt = { ...ROOT_LOGIN, method, ...extra };
    const first = await mk(`j17-${method}`, [a], opt); await precheck(first.id); assert.equal((await plan(first.id, one)).ok, true); await wave(first.id); assert.equal(st(first.id, a)[0], 'changed'); await R.closeOp(first.id);
    // 다른 작전에서 같은 문구 · 같은 값을 넣었다 — 지금 값과 같아 거절된다
    const o = await mk(`j17-${method}-b`, [a], opt); await precheck(o.id); const cur = sa.acc.root;
    const text = scope ? `${o.id}\n${scope}\n${one.single.values[scope]}` : `${o.id}\n${one.secret}`; const fp = await L.fingerprint(text);
    await O.setOp(o.id, { cfg: { ...(await O.opRow(o.id)).cfg, ...(scope ? { singleFps: { [scope]: fp } } : {}), secretFp: scope ? 'x' : fp } });   // 지문은 적혔고 값은 남지 않았다(값 기록이 실패한 회차)
    const r = await plan(o.id, one); assert.deepEqual([r.ok, r.failureCount, r.secretLocked === true], [false, 1, false], `${method}: 다른 문구 · 값을 넣으면 된다`);
    db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event) VALUES (1, 'j-t-x', 'root', ?, 'planned')", o.id);   // 이 회차가 만든 값이 하나라도 있다
    const r2 = await plan(o.id, one); assert.deepEqual([r2.ok, r2.secretLocked === true], [false, true], `${method}: 이미 정해졌다`); assert.equal(await val(a.key, 'root', 'cur'), cur);
  }
});

test('⑱ 남은 서버 전부를 넣는 시작은 단계 이름과 무관하게 전체 단계다 — 새 값이 빠져 단계에서 빠진 서버도 남은 서버다: 그 서버까지 넣는 시작이 승인을 받는다', async () => {
  await reset({ waves: [50, 100], twoPerson: true }); const [a, b, c] = ['a', 'b', 'c'].map((x) => lin(`j-z-${x}`)); for (const t of [a, b, c]) put(t, both());
  const o = await mk('j18', [a, b, c], ROOT_THEN_ADMIN); await precheck(o.id); await plan(o.id);
  { const pv = await R.previewWave(o.id); assert.deepEqual([pv.wave, pv.rows.length, pv.isLast], [0, 3, true], '시험 대수(5대) 안의 회차는 시험이 곧 전체다'); }
  db.run('UPDATE op_targets SET wave = 0, pilot = 1 WHERE op_id = ? AND key != ?', o.id, c.key); await O.setOp(o.id, { status: 'paused', phase: 'wave', wave: 0 });
  for (const t of [a, b]) db.run("UPDATE op_targets SET accounts = '[\"root\",\"admin\"]' WHERE op_id = ? AND key = ?", o.id, t.key);   // 새 값이 빠진 계정이 생겼다
  const pv = await R.previewWave(o.id); assert.deepEqual([pv.wave, pv.rows.map((t) => t.key), pv.isLast, pv.released.sort()], [0, [c.key], false, [a.key, b.key].sort()]);
  const first = await R.startWave(o.id, { by: 'alice' }); assert.equal(first.needApproval, undefined, '두 대가 남았다 — ‘남은 서버를 모두 바꾸는 시작’ 이 아니다'); await first.done; assert.equal(st(o.id, c)[0], 'changed');
  await plan(o.id); const seen = []; for (let i = 0; i < 4; i += 1) { const p = await R.previewWave(o.id); const r = await R.startWave(o.id, { by: 'alice' }); seen.push([p.rows.length, r.needApproval === true, r.why]); if (r.needApproval) break; await r.done; }
  assert.deepEqual(seen, [[1, false, undefined], [1, true, 'last']], '마지막 한 대를 넣는 시작이 승인을 받는다');
});

test('⑲ 다시 대기로 — 돌리지 못한 수를 알리고, 회차의 갱신 시각(화면이 다음 단계를 다시 묻는 표지)과 단계 칸을 그때의 사실로 맞춘다', async () => {
  await reset(); const [a, b] = ['j-rt-a', 'j-rt-b'].map((x) => lin(x)); put(a, both({ change: 'error' })); put(b, both());
  const o = await mk('j19', [a, b], ROOT_LOGIN); await precheck(o.id); await plan(o.id); await wave(o.id); assert.deepEqual([st(o.id, a)[0], st(o.id, b)[0]], ['failed', 'changed']);
  db.run("UPDATE ops SET updated_at = 5, phase = 'x' WHERE id = ?", o.id);
  assert.deepEqual(await R.retryTargets(o.id, [a.key, b.key, 'vm:vc1:none']), { reset: 1, skipped: 2, renew: 0, held: 0 }, '바뀐 서버 · 모르는 서버는 돌리지 않았다고 센다');
  const now = db.get('SELECT updated_at, phase FROM ops WHERE id = ?', o.id); assert.ok(now.updated_at > 5, '갱신 시각'); assert.equal(now.phase, (await O.opView(o.id)).phase); assert.equal(now.phase, 'wave');
});

test('⑳ 천 대가 넘는 서버도 한 번에 전부 대기로 돌린다 — 후보가 어긋난 서버는 통하던 조합까지 지워 점검부터, 정책이 거절한 서버는 점검을 그대로 두고', async () => {
  await reset(); const rows = Array.from({ length: 2300 }, (_, i) => lin(`j-many-${i}`)); const o = await mk('j20', rows, ROOT_LOGIN);
  const all = (state, reason, where) => db.run(`UPDATE op_targets SET state = ?, reason = ?, wave = 1, pilot = 1, done_at = 7, pre_state = 'pending', pre_reason = '', pre_at = 5, combo = '{"a":"root","fp":"x"}' WHERE op_id = ? AND ${where}`, state, reason, o.id);
  all('mismatch', 'auth-reject', 'seq % 2 = 0'); all('failed', 'policy-reject', 'seq % 2 = 1');
  assert.deepEqual(await R.retryTargets(o.id, rows.map((t) => t.key)), { reset: 2300, skipped: 0, renew: 0, held: 0, recheck: 1150 });
  assert.deepEqual(db.all("SELECT state, reason, wave, pilot, done_at, pre_state, pre_at, combo IS NULL AS lost, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 ORDER BY lost", o.id).map((r) => ({ ...r })), [
    { state: 'pending', reason: '', wave: -1, pilot: 0, done_at: null, pre_state: 'pending', pre_at: 5, lost: 0, n: 1150 },
    { state: 'pending', reason: '', wave: -1, pilot: 0, done_at: null, pre_state: null, pre_at: null, lost: 1, n: 1150 }]);
});

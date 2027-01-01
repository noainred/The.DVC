// v3.141 — 비밀번호 일괄 변경 점검 7회차: 실행의 시작과 끝. 저장이 실패하거나 · 시계가 되돌아가거나 · 실행이 겹치거나 · 결과를 모르는 서버가 쌓여도 회차가 굳지 않고, 못 본 서버를 '봤다' 고 적지 않는다.
//   ① 끝을 쓰지 못한 실행 · 시작 한 트랜잭션 · 닫기 한 트랜잭션  ② 주소를 모르는 서버의 잠금  ③ 차단기(시계 · 결과 모름 과반 · 이어 하기의 확인)
//   ④ 회차 메모(도는 중에 바로 · 순서 · 한 줄로 합침 · 보내지 못한 서버)  ⑤ 주기 재검증의 예약(못 본 서버만 다시)  ⑥ 검증에서 거부된 서버의 짝 메모 · 변경할 때 제외된 서버의 다시 대기
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhunt3123i');
const { O, R, X, E, L, St, db, C, lin, put, reset, mk, row, st, led, val, age, precheck, plan, wave, verify, op, edgeTurn } = B;
const { REASONS, breakerVerdict } = await import('../src/pwrotate/classify.js');
const { CREDSYNC_REASONS } = await import('../src/pwrotate/sanitize.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const srv = (o = {}) => ({ acc: { root: C[0] }, ...o });
const fleet = (tag, n, o = {}) => Array.from({ length: n }, (_, i) => lin(`${tag}-${i + 1}`, o));
const ready = async (name, rows, extra = {}) => { const o = await mk(name, rows, { accounts: { linuxLogin: ['root'] }, ...extra }); await precheck(o.id); await plan(o.id); return o.id; };
const states = (id) => db.all('SELECT state, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY state', id).reduce((o, r) => ({ ...o, [r.state]: r.n }), {});
const cfg = async (id) => (await op(id)).cfg;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (fn, ms = 2000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await sleep(5); } throw new Error('기다린 일이 일어나지 않았습니다(시험)'); };
/** 저장이 실패하는 동안 — match 를 주면 그 문장만, 없으면 전부. 되돌리는 함수를 돌려준다. */
const broken = (match = null) => {
  const keep = { run: db.run, tx: db.tx, txDurable: db.txDurable }; const boom = () => Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR' });
  db.run = (sql, ...a) => { if (!match || match.test(sql)) throw boom(); return keep.run.call(db, sql, ...a); };
  if (!match) { db.tx = () => { throw boom(); }; db.txDurable = db.tx; }
  return () => Object.assign(db, keep);
};
/** 시계를 옮긴다(밀리초를 더한다). fn 이 끝나면 되돌린다. */
const real = Date.now;
const clock = { off: 0 };
const withClock = async (fn) => { clock.off = 0; Date.now = () => real() + clock.off; try { return await fn(); } finally { Date.now = real; } };

/* ═══ ① 끝 · 시작 · 닫기의 기록 ═══ */

test('① 저장이 실패해 끝을 쓰지 못한 실행은 굳지 않는다 — 저장이 되면 조회 · 다음 동작이 끝을 쓴다(보낸 서버는 결과 모름 · 보내지 않은 서버는 대기)', async () => {
  for (const how of ['recover', 'verify', 'close', 'tick']) {
    await reset({ batchSize: 2, concurrency: 1 });
    const rows = fleet(`full-${how}`, 6); let fix = null;
    rows.forEach((t, i) => put(t, srv({ change: () => { if (i === 0) fix = broken(); return 'ok'; } })));
    const id = await ready(`full-${how}`, rows);
    try {
      await wave(id);
      assert.equal(R.isRunning(id), false); assert.equal((await op(id)).status, 'running', '아직 끝을 쓰지 못했다');
      await R.recover();   // 조회는 막지 않는다
      for (const go of [() => R.startVerify(id), () => R.closeOp(id), () => R.startPrecheck(id), () => R.retryTargets(id, [])]) await assert.rejects(go, (e) => e.status === 503 && /디스크 여유 공간/.test(e.message));
    } finally { fix?.(); }
    if (how === 'recover') { await R.recover(); const at = (await op(id)).updated_at; await sleep(3); await R.recover(); assert.equal((await op(id)).updated_at, at, '한 번만 쓴다 — 조회할 때마다 갱신 시각이 바뀌면 화면이 대상 전체를 다시 읽는다'); } else if (how === 'tick') await R.tick(); else if (how === 'verify') { const r = await verify(id); assert.equal(r.started, 1); } else assert.equal((await R.closeOp(id)).ok, true);
    const o = await op(id); assert.equal(o.status, how === 'close' ? 'done' : 'paused', how); assert.match(o.note, /^실행 중 오류로 멈췄습니다/, how);
    assert.deepEqual(states(id), how === 'verify' ? { changed: 1, pending: 5 } : { sent: 1, pending: 5 }, how);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state = 'running'", id).n, 0);
  }
});

test('① 끝을 쓰지 못한 채 포탈이 다시 떠도 같다 — 재시작 메모는 화면에 있는 말로 다음 할 일을 적는다', async () => {
  await reset({ batchSize: 2, concurrency: 1 });
  const rows = fleet('reboot', 4); let fix = null; rows.forEach((t, i) => put(t, srv({ change: () => { if (i === 0) fix = broken(); return 'ok'; } })));
  const id = await ready('reboot', rows); try { await wave(id); } finally { fix?.(); }
  R._resetRunnerForTest(); await R.recover();
  const o = await op(id); assert.equal(o.status, 'paused'); assert.match(o.note, /포탈이 다시 시작되어 멈췄습니다 — .*‘결과 모르는 서버 검증’.*이어서 시작하세요/); assert.deepEqual(states(id), { sent: 1, pending: 3 });
});

test('① 닫힌 회차의 재검증이 끝을 쓰지 못해도 회차 상태 · 메모는 그대로이고, 다음 재검증이 된다', async () => {
  await reset({ concurrency: 1 }); const rows = fleet('closedfull', 2); rows.forEach((t) => put(t, srv())); const id = await ready('closedfull', rows); await wave(id); await R.closeOp(id);
  const before = await op(id); const fix = broken();   // 보류를 적지 못하므로 로그인도 나가지 않는다
  try { await assert.rejects(() => R.startVerify(id, { re: true }).then((r) => r.done).then(() => { if (!R.isRunning(id)) throw Object.assign(new Error('끝났다'), { status: 1 }); }), (e) => e.status === 1 || e.status === 503); } finally { fix(); }
  const n = B.servers.get(rows[0].ip).log.length; await R.recover(); const o = await op(id); assert.deepEqual([o.status, o.note], [before.status, before.note]);
  await verify(id, { re: true }); assert.equal(B.servers.get(rows[0].ip).log.length > n, true); assert.deepEqual(states(id), { changed: 2 });
});

test('① ‘돌지 않음’ 은 끝을 쓴 뒤에 알린다 — 그 사이에 ‘진행 중인데 도는 것이 없는’ 회차가 보이지 않는다', async () => {
  await reset(); const [t] = fleet('order', 1); put(t, srv()); const id = await ready('order', [t]);
  const seen = []; const run0 = db.run; db.run = (sql, ...a) => { if (/^UPDATE ops SET status = \?, note = \?/.test(sql)) seen.push(R.isRunning(id)); return run0.call(db, sql, ...a); };
  try { await wave(id); await verify(id, { re: true }); } finally { db.run = run0; }
  assert.deepEqual(seen, [true, true]); assert.equal((await op(id)).status, 'idle');
});

test('① 상태 조회는 도는 회차 · 막 시작하는 회차를 ‘멈춤’ 으로 만들지 않는다', async () => {
  await reset({ concurrency: 1 }); const [t] = fleet('peek', 1); const sv = put(t, srv()); const id = await ready('peek', [t]);
  const seen = []; const look = async () => { await R.recover(); seen.push([db.get('SELECT status FROM ops WHERE id = ?', id).status, row(id, t).state]); };
  const base = B.chan('guest'); let peek = false; X._setChannelsForTest(() => ({ guest: { ...base, open: async (...x) => { if (peek) await look(); return base.open(...x); } } }));
  const run0 = db.run; const asked = []; db.run = (sql, ...a) => { const r = run0.call(db, sql, ...a); if (/^UPDATE ops SET status = \?/.test(sql) && a[0] === 'running') for (let i = 0; i < 3; i += 1) asked.push(R.recover()); return r; };   // 상태를 '진행 중' 으로 쓴 바로 그 틱의 조회
  peek = true; try { await wave(id); await verify(id, { re: true }); } finally { db.run = run0; }
  await Promise.all(asked); assert.ok(asked.length >= 6); assert.deepEqual([...new Set(seen.map(String))], ['running,running', 'running,changed']); assert.deepEqual([st(id, t), sv.changed], [['changed', ''], ['root']]);
});

test('① 시작하는 중(‘진행 중’ 으로 쓴 뒤 실행이 등록되기 전)에 끼어든 상태 조회가 그 회차를 ‘멈춤’ 으로 뒤집지 않는다', async () => {
  await reset({ concurrency: 1 }); const [t] = fleet('slip', 1); put(t, srv()); const id = await ready('slip', [t]);
  const base = B.chan('guest'); let go; const gate = new Promise((r) => { go = r; }); X._setChannelsForTest(() => ({ guest: { ...base, open: async (...x) => { await gate; return base.open(...x); } } }));
  const p = R.startPrecheck(id, { all: true }); const asked = []; for (let i = 0; i < 60; i += 1) { asked.push(R.recover()); await null; }   // 조회가 도착하는 순간을 한 걸음씩 옮겨 가며
  const { done } = await p; await Promise.all(asked); assert.deepEqual([(await op(id)).status, (await op(id)).note], ['running', '']); go(); await done; assert.equal((await op(id)).status, 'idle');
});

test('① 단계 시작은 통째로 적히거나 전혀 적히지 않는다 — 재검증 예약은 시작과 함께 걸려, 도중에 오류로 멈춘 실행이 바꾼 서버도 재검증된다', async () => {
  await reset({ reverifyHours: 1, batchSize: 1, concurrency: 1 });
  const rows = fleet('start', 4); let fix = null; rows.forEach((t, i) => put(t, srv({ change: () => { if (i === 1) fix = broken(/^UPDATE op_targets SET state = /); return 'ok'; } })));
  const id = await ready('start', rows);
  for (const sql of [/^UPDATE ops SET status = \?, phase = \?/, /^UPDATE ops SET cfg = json_set/]) {
    const undo = broken(sql); try { await assert.rejects(() => R.startWave(id, { by: 'alice' }), (e) => e.status === 503 && /시작을 기록하지 못했습니다\(저장 실패\)/.test(e.message)); } finally { undo(); }
    const o = await op(id); assert.deepEqual([o.status, o.wave, o.cfg.reverifyAt || null, R.isRunning(id)], ['idle', -1, null, false]); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND wave >= 0', id).n, 0);
  }
  try { await wave(id); } finally { fix?.(); }
  await R.recover(); assert.equal((await op(id)).status, 'paused'); assert.ok(states(id).changed >= 1); assert.ok((await cfg(id)).reverifyAt > Date.now(), '예약이 있다');
  await R.closeOp(id);
  await withClock(async () => { clock.off = 2 * B.HOUR; const n = B.servers.get(rows[0].ip).log.length; await R.tick(); await until(() => !R.isRunning(id)); assert.ok(B.servers.get(rows[0].ip).log.length > n, '바꾼 서버를 다시 확인했다'); assert.ok((await cfg(id)).reverifiedAt); });
});

test('① 닫기는 한 번에 닫힌다 — 예정 값을 거두다 끊겨도 열린 회차로 남지 않고(다음 점검이 거둔다), 닫힘을 쓰지 못하면 후보까지 그대로라 이어 할 수 있다', async () => {
  for (const how of ['tick', 'again', 'restart']) {
    await reset(); const rows = fleet(`cl-${how}`, 3); rows.forEach((t) => put(t, srv())); const id = await ready(`cl-${how}`, rows);
    const left = () => db.get("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", id).n; assert.equal(left(), 3);
    const undo = broken(/^INSERT INTO ledger_hist/); let r; try { r = await R.closeOp(id); } finally { undo(); }
    assert.deepEqual(r, { ok: true, attentionLeft: 0 }); assert.equal((await op(id)).status, 'done'); assert.equal(db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', id).n, 0); assert.equal(left(), 3);
    if (how === 'restart') { R._resetRunnerForTest(); await R.recover(); }
    if (how === 'again') { assert.equal((await R.closeOp(id)).already, true); } else await R.tick();
    const all0 = db.all; let swept = 0; db.all = (sql, ...a) => { if (/FROM ledger WHERE plan_op = \? AND phase = 'planned'/.test(sql)) swept += 1; return all0.call(db, sql, ...a); }; try { await R.tick(); } finally { db.all = all0; } assert.equal(swept, 0, '다 거둔 회차를 틱마다 다시 훑지 않는다');
    assert.equal(left(), 0, how); assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE op_id = ? AND event = 'closed'", id).n, 3, '이력에는 남는다(한 번씩)');
  }
  await reset(); const [t] = fleet('cl-tx', 1); put(t, srv()); const id = await ready('cl-tx', [t]);
  const undo = broken(/^UPDATE ops SET status/); try { await assert.rejects(() => R.closeOp(id), (e) => e.code === 'ERR_SQLITE_ERROR'); } finally { undo(); }
  assert.equal((await op(id)).status, 'idle'); assert.ok(db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', id).n > 0, '후보가 남아 있다'); await wave(id); assert.deepEqual(st(id, t), ['changed', '']);
});

/* ═══ ② 주소를 모르는 서버 ═══ */

test('② 주소를 모르는 서버(Tools 가 IP 를 알려 주지 않는 VM)도 두 회차가 겹치지 않는다 — 방금 검증된 새 값에 ‘재검증 거부’ 표지가 붙지 않는다', async () => {
  await reset(); const t = lin('noip', { ip: '' }); const sv = put(t, srv());
  const a = await ready('noip-a', [t]); await wave(a); await R.closeOp(a); const b = await ready('noip-b', [t]);
  const base = B.chan('guest'); let gate = null; let entered; const at = new Promise((r) => { entered = r; });
  X._setChannelsForTest(() => ({ guest: { ...base, open: async (...x) => { if (gate) { const g = gate; gate = null; entered(); await g; } return base.open(...x); } } }));
  let go; gate = new Promise((r) => { go = r; });
  const rv = await R.startVerify(a, { re: true }); await at;   // 재검증이 원장 값을 읽고 접속하려는 순간
  const w = wave(b); await Promise.race([w, sleep(150)]); assert.equal(sv.changed.length, 1, '재검증이 끝날 때까지 다른 회차는 바꾸지 않는다');
  go(); await rv.done; await w; assert.equal(sv.changed.length, 2);
  assert.deepEqual([st(a, t), st(b, t)], [['changed', ''], ['changed', '']]); assert.equal(await L.isStale(t.key, 'root'), false);
});

/* ═══ ③ 차단기 ═══ */

test('③ 시계가 뒤로 가도 차단기가 선다 — 이어 할 때는 앞 실행의 실패를 다시 세지 않는다', async () => {
  await reset({ batchSize: 1, concurrency: 1 });
  const rows = fleet('clk', 9); let bad = true; rows.forEach((t, i) => put(t, srv({ change: () => { if (i === 1) clock.off = -60_000; return bad ? 'policy' : 'ok'; } })));
  const id = await ready('clk', rows, { pilotCount: 200 }); await R.recover();
  db.run('UPDATE op_targets SET wave = 0 WHERE op_id = ?', id); await O.setOp(id, { wave: 0, phase: 'wave' });   // 시험 대수 상한 없이 한 단계에 전부
  await withClock(async () => {
    await wave(id, { ackAttention: true }); assert.deepEqual(states(id), { failed: 3, pending: 6 }); assert.match((await op(id)).note, /^차단기: 연속 3대 실패 — 멈췄습니다/); assert.equal((await cfg(id)).trip.why, 'consecutive');
    bad = false; clock.off = -120_000; await wave(id, { ackAttention: true }); assert.deepEqual(states(id), { failed: 3, changed: 6 }); assert.equal((await cfg(id)).trip, null); assert.equal((await op(id)).status, 'idle');
  });
});

test('③ 결과 모름 · 검증 대기가 절반을 넘으면 멈춘다 — 검증 대기는 사람이 살펴보고 이어 하면 다시 서지 않고, 결과 모름은 다시 선다', async () => {
  for (const [how, state, word] of [['lost', 'sent', '결과 모름'], ['ok', 'verify-pending', '검증 대기']]) {
    await reset({ batchSize: 5, concurrency: 5 });
    const rows = fleet(`dark-${how}`, 36); rows.forEach((t) => { const sv = put(t, srv()); sv.change = () => { sv.down = true; return how; }; });   // 바꾼 뒤 다시 닿지 않는다
    const id = await ready(`dark-${how}`, rows, { pilotCount: 1 }); await wave(id); assert.equal((await op(id)).status, 'idle'); assert.equal(states(id)[state], 1, how);
    assert.deepEqual(st(id, rows.find((t) => row(id, t).wave === 0)), [state, 'network'], '사유는 확인하지 못한 까닭이다(시한이 아니다)');
    await wave(id, { ackAttention: true });
    if (state === 'sent') {
      const o = await op(id); assert.equal(states(id).sent, 11, '10대에서 멈춘다(예전에는 단계 끝까지 갔다)'); assert.equal(o.status, 'paused'); assert.equal(o.cfg.trip.why, 'unreachable'); assert.match(o.note, /^차단기: 끝난 10대 가운데 절반 넘게 확인하지 못했습니다\(결과 모름 10대\) — 멈췄습니다/);
      await wave(id, { ackAttention: true }); assert.equal(states(id).sent, 21, '살펴봤다고 해도 결과 모름이 또 쌓이면 다시 멈춘다');
    } else assert.deepEqual([states(id), (await op(id)).status, (await cfg(id)).trip], [{ 'verify-pending': 36 }, 'idle', null], `${word} — 사람이 시험 단계에서 살펴본 사정이다`);
  }
  // 살펴보지 않은 검증 대기는 멈춘다(앞 단계에는 없던 일)
  await reset({ batchSize: 5, concurrency: 5 }); const rows = fleet('dark-new', 30); rows.forEach((t, i) => { const sv = put(t, srv()); if (i) sv.change = () => { sv.down = true; return 'ok'; }; });
  const id = await ready('dark-new', rows, { pilotCount: 1 }); await wave(id); await wave(id); assert.deepEqual(states(id), { changed: 1, 'verify-pending': 10, pending: 19 }); assert.match((await op(id)).note, /\(검증 대기 10대\)/);
});

test('③ 살펴봤다는 확인은 **이미 있던 검증 대기** 에만 듣는다 — 결과 모름 · 새로 생긴 검증 대기 · 확인 없이 시작한 단계는 다시 멈춘다', async () => {
  const dark = (how) => (t) => { const sv = B.servers.get(t.ip); sv.change = () => { sv.down = true; return how; }; };
  const go = async (tag, n, waves, first) => { await reset({ batchSize: 5, concurrency: 5, waves }); const rows = fleet(tag, n); rows.forEach((t) => put(t, srv())); if (first) dark(first)(rows[0]); const id = await ready(tag, rows, { pilotCount: 1 }); await wave(id); return { id, rows }; };
  const a = await go('ok-a', 30, [100], 'ok'); a.rows.slice(1).forEach(dark('lost')); await wave(a.id, { ackAttention: true });   // 검증 대기를 확인하고 이어 했는데 이번에는 결과를 모른다
  assert.deepEqual(states(a.id), { 'verify-pending': 1, sent: 10, pending: 19 }); assert.match((await op(a.id)).note, /\(결과 모름 10대\)/);
  const b = await go('ok-b', 30, [100], ''); b.rows.slice(1).forEach(dark('ok')); await wave(b.id, { ackAttention: true });   // 확인 칸을 켠 채 시작했지만 그때는 검증 대기가 없었다
  assert.deepEqual(states(b.id), { changed: 1, 'verify-pending': 10, pending: 19 }); assert.match((await op(b.id)).note, /\(검증 대기 10대\)/);
  const c = await go('ok-c', 40, [25, 100], 'ok'); await wave(c.id, { ackAttention: true }); assert.deepEqual(states(c.id), { 'verify-pending': 1, changed: 9, pending: 30 });
  c.rows.slice(1).forEach(dark('ok')); await wave(c.id);   // 앞 단계에는 확인할 것이 없어 묻지 않았다
  assert.deepEqual(states(c.id), { 'verify-pending': 11, changed: 9, pending: 20 }); assert.equal((await op(c.id)).status, 'paused');
});

test('③ 결과 모름 · 검증 대기는 실패율의 분모에 들지 않고 연속 실패를 끊지도 않는다 — 두 판정 함수가 같고, 뒤에 아무리 많이 쌓여도 앞의 연속 실패를 가리지 않는다', async () => {
  const list = (s) => s.split(' ').map((x) => ({ state: { f: 'failed', c: 'changed', s: 'sent', v: 'verify-pending' }[x], reason: x === 'f' ? `r${Math.random()}` : '' }));
  const both = (rows, lim) => { const g = new Map(); for (const r of rows) { const k = `${r.state}|${r.reason}`; g.set(k, { ...r, n: (g.get(k)?.n || 0) + 1 }); } return [breakerVerdict(rows, lim), R.breakerVerdictAgg({ groups: [...g.values()], tail: [...rows].reverse() }, lim)]; };
  const lim = { consecutive: 3, sameReason: 50, minSample: 5, failPct: 30 };
  for (const v of both(list('f c s f c s c s v'), lim)) assert.deepEqual([v.trip, v.why, v.n, v.of], [true, 'rate', 2, 5]);
  for (const v of both(list('c c f f s v f s'), { ...lim, minSample: 200 })) assert.deepEqual([v.trip, v.why, v.n], [true, 'consecutive', 3]);
  await reset(); const rows = fleet('tail', 90); rows.forEach((t) => put(t, srv())); const o = await mk('tail', rows); const st0 = (i) => (i < 3 ? 'failed' : i % 2 ? 'sent' : 'verify-pending');
  rows.forEach((t, i) => db.run('UPDATE op_targets SET wave = 0, state = ?, reason = ?, done_at = ? WHERE op_id = ? AND key = ?', st0(i), `r${i}`, 1_000 + i, o.id, t.key));
  const inp = R.breakerInput(db, o.id, 0, 0, { consecutive: 3 }); assert.deepEqual(inp.tail.map((r) => r.state), ['failed', 'failed', 'failed']); assert.equal(R.breakerVerdictAgg(inp, lim).why, 'consecutive');
});

test('③ 차단기가 멈춘 회차는 확인할 서버가 0대여도(전부 닿지 못함) 확인하고서야 이어진다 — 사람이 멈춘 회차는 묻지 않는다', async () => {
  await reset({ batchSize: 5, concurrency: 5 }); const rows = fleet('trip', 30); rows.forEach((t) => put(t, srv())); const id = await ready('trip', rows, { pilotCount: 1 }); await wave(id);
  for (const t of rows) B.servers.get(t.ip).down = true;
  await wave(id); assert.deepEqual(states(id), { changed: 1, unreachable: 10, pending: 19 });
  await assert.rejects(() => R.startWave(id, { by: 'alice' }), (e) => e.status === 409 && e.needAck === true && e.attention === 0 && e.trip === 'unreachable' && /^차단기가 이 회차를 멈췄습니다 — .*확인한 뒤 이어서 시작하세요$/.test(e.message));
  // 점검 · 검증을 돌려도 물음은 사라지지 않는다 — 변경 실행이 시작돼야 지워진다
  await verify(id, { re: true }); assert.equal((await cfg(id)).trip.why, 'unreachable'); assert.match((await op(id)).note, /^차단기:/);
  const mid = []; for (const t of rows) Object.assign(B.servers.get(t.ip), { down: false, change: () => { mid.push(JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg).trip); return 'ok'; } });
  await wave(id, { ackAttention: true }); assert.equal(mid.length, 19); assert.ok(mid.every((x) => x === null), '시작한 순간 물음이 사라진다'); assert.deepEqual(states(id), { changed: 20, unreachable: 10 }); assert.equal((await cfg(id)).trip, null);
  // 사람이 멈춤 — 확인할 서버가 없으면 곧바로 이어진다
  await reset({ batchSize: 1, concurrency: 1 }); const two = fleet('hand', 3); two.forEach((t) => put(t, srv())); const h = await ready('hand', two); B.servers.get(two[0].ip).change = () => { R.stopOp(h); return 'ok'; };
  await wave(h); assert.deepEqual([states(h), (await op(h)).status], [{ changed: 1, pending: 2 }, 'paused']); await wave(h); assert.deepEqual(states(h), { changed: 3 });
});

test('③ 같은 원인으로 선 차단기의 메모는 사유 코드가 아니라 화면이 쓰는 말이다', async () => {
  await reset({ batchSize: 1, concurrency: 1, breaker: { consecutive: 20, sameReason: 2, minSample: 200, failPct: 90 } }); const rows = fleet('same', 5); rows.forEach((t) => put(t, srv({ change: 'policy' })));
  const id = await ready('same', rows); await wave(id); const { note } = await op(id); assert.ok(note.startsWith(`차단기: 같은 원인(${REASONS['policy-reject']}) 2대`), note); assert.equal(note.includes('policy-reject'), false);
});

/* ═══ ④ 회차 메모 ═══ */

test('④ 엣지 문제는 도는 중에 바로 메모에 보이고, 보내지 못한 서버가 남으면 ‘멈춤’ 이다 — 메모를 적는다고 회차의 갱신 시각이 바뀌지 않는다', async () => {
  await reset({ batchSize: 1, concurrency: 1 }); const far = fleet('far', 3, { exec: 'edge:edge-x', corp: 'vc2' }); const [near] = fleet('near', 1); [...far, near].forEach((t) => put(t, srv()));
  const o = await mk('memo', [...far, near], { accounts: { linuxLogin: ['root'] } }); const id = o.id;
  const pc = await R.startPrecheck(id); for (let i = 0; i < 3; i += 1) await edgeTurn('edge-x'); await pc.done; await plan(id);
  let go; const gate = new Promise((r) => { go = r; }); const sv = B.servers.get(near.ip); const base = B.chan('guest');
  X._setChannelsForTest(() => ({ guest: { ...base, open: async (t, ...x) => { if (t.host === near.ip) await gate; return base.open(t, ...x); } } }));
  const w = await R.startWave(id, { by: 'alice' }); await until(() => E._peekForTest().length); const was = (await op(id)).updated_at;
  assert.deepEqual(E.takeEdgeJobs('edge-x', { startAck: true, tls: false, enc: true }), []);   // 평문으로 묻는 엣지 — 비밀을 내려보내지 않는다(= 보내지 못함)
  const mid = await until(async () => { const x = await op(id); return x.note ? x : null; });
  assert.match(mid.note, /^법인 엣지 ‘edge-x’ .*평문 http/); assert.deepEqual([mid.status, mid.updated_at, R.isRunning(id)], ['running', was, true]);
  go(); await w.done; const end = await op(id); assert.equal(sv.changed.length, 1); assert.equal(end.status, 'paused');
  assert.match(end.note, /^법인 엣지 ‘edge-x’ .* · 보내지 못한 서버 3대가 이 단계에 남아 있습니다 — 까닭을 고친 뒤 이어서 시작하세요$/); assert.equal(end.note.match(/평문 http/g).length, 1);
  assert.deepEqual(states(id), { changed: 1, pending: 3 });
  // 까닭이 풀리면 이어서 시작한다 — 남은 서버만
  const w2 = await R.startWave(id, { by: 'alice' }); assert.equal(w2.started, 3); for (let i = 0; i < 3; i += 1) await edgeTurn('edge-x'); await w2.done; assert.deepEqual([states(id), (await op(id)).status], [{ changed: 4 }, 'idle']);
});

test('④ 엣지가 자기 등록부를 갱신한 결과는 묶음마다가 아니라 엣지마다 한 줄로 합치고, 멈춘 까닭 · 문제가 그보다 앞에 온다', async () => {
  await reset({ batchSize: 1, concurrency: 1, credSync: true }); const rows = fleet('sum', 5, { exec: 'edge:edge-y' }); rows.forEach((t) => put(t, srv())); const o = await mk('sum', rows, { accounts: { linuxLogin: ['root'] } }); const id = o.id;
  const pc = await R.startPrecheck(id); for (let i = 0; i < 5; i += 1) await edgeTurn('edge-y'); await pc.done; await plan(id);
  const w = await R.startWave(id, { by: 'alice' });
  for (let i = 0; i < 4; i += 1) await edgeTurn('edge-y', async (job, targets) => ({ ok: true, results: await X.runBatch({ mode: 'change', targets }, { concurrency: 1 }), credsync: { updated: i ? 0 : 1, skipped: i ? 2 : 0, failed: 0, reasons: i ? { 'not-found': 2 } : {} } }));
  await edgeTurn('edge-y', () => ({ ok: false, reason: '엣지가 지어낸 말' })); await w.done;
  const { note } = await op(id); assert.equal(note.split('법인 엣지 ‘edge-y’ 저장 계정').length, 2, note); assert.ok(note.includes(`법인 엣지 ‘edge-y’ 저장 계정 — 갱신 1, 건너뜀 6(${CREDSYNC_REASONS['not-found']} 6)`), note); assert.match(note, /^법인 엣지 ‘edge-y’: 엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요 · /); assert.equal(note.includes('지어낸'), false);
});

test('④ 점검 · 검증이 오류로 회신해도 ‘바뀌었는지는…’ 이라 말하지 않고, 앞 실행의 메모 뒤에 잇는다', async () => {
  await reset({ batchSize: 5 }); const rows = fleet('pcerr', 2, { exec: 'edge:edge-z' }); rows.forEach((t) => put(t, srv())); const o = await mk('pcerr', rows, { accounts: { linuxLogin: ['root'] } });
  const pc = await R.startPrecheck(o.id); await edgeTurn('edge-z', () => ({ ok: false })); await pc.done; const { note, status } = await op(o.id); assert.match(note, /^법인 엣지 ‘edge-z’: 엣지가 실행 오류로 회신했습니다/); assert.equal(/바뀌었는지/.test(note), false); assert.equal(status, 'idle');
});

/* ═══ ⑤ 주기 재검증의 예약 ═══ */

/** 재검증 1시간 뒤 · 서버 n 대를 바꾸고 닫은 회차. */
const dueOp = async (tag, n, o = {}) => {
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifiedAt', 1)");   // 앞 시험의 예약 — 한 틱은 한 회차만 돈다
  await reset({ reverifyHours: 1, tryWindowMin: 60, ...o }); const rows = fleet(tag, n, o.row || {}); rows.forEach((t) => put(t, srv())); const id = await ready(tag, rows); await wave(id); await R.closeOp(id); assert.deepEqual(states(id), { changed: n });
  const sv = rows.map((t) => B.servers.get(t.ip)); return { id, rows, sv, logs: () => sv.map((s) => s.log.length) };
};
const tickDone = async (id) => { await R.tick(); await until(() => !R.isRunning(id)); };
const H1 = 3_600_000;

test('⑤ 재검증 시각에 닿지 못한 서버가 있으면 ‘끝남’ 으로 적지 않고 그 서버만 뒤에 다시 본다 — 이미 통과한 서버에는 다시 로그인하지 않는다', async () => {
  const { id, rows, sv, logs } = await dueOp('due', 3);
  await withClock(async () => {
    await tickDone(id); assert.equal((await cfg(id)).reverifyTries, 0, '아직 때가 아니다');
    clock.off = H1 + 60_000; sv[2].down = true; const n0 = logs(); await tickDone(id); let c = await cfg(id);
    assert.deepEqual([c.reverifiedAt, c.reverifyTries], [null, 1]); assert.ok(logs()[0] > n0[0] && logs()[1] > n0[1]); assert.ok(Math.abs(c.reverifyAt - Date.now() - H1) < 5_000, '시도 창(1시간) 뒤에 다시');
    const n1 = logs(); await tickDone(id); assert.deepEqual(logs(), n1, '때가 되기 전에는 아무것도 하지 않는다');
    clock.off += H1 + 60_000; sv[2].down = false; sv[2].acc.root = 'Someone-Else-1!'; await tickDone(id); c = await cfg(id);
    assert.deepEqual(logs().slice(0, 2), n1.slice(0, 2), '통과한 두 대에는 로그인하지 않았다'); assert.ok(logs()[2] > n1[2]); assert.deepEqual(st(id, rows[2]), ['check', 'verify-reject']); assert.ok(c.reverifiedAt); assert.equal(c.reverifyTries, 2);
    clock.off += 100 * H1; const n2 = logs(); await tickDone(id); assert.deepEqual(logs(), n2, '끝난 뒤에는 다시 돌지 않는다');
  });
});

test('⑤ 재검증 시각은 단계가 **끝난** 때부터 재고, 재검증이 끝난 뒤 다음 단계를 넣으면 예약이 새로 걸린다(새 단계의 서버도 재검증된다)', async () => {
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifiedAt', 1)"); await reset({ reverifyHours: 1, tryWindowMin: 60 }); const rows = fleet('two', 3); rows.forEach((t) => put(t, srv())); const id = await ready('two', rows, { pilotCount: 1 });
  await withClock(async () => {
    B.servers.get(rows[0].ip).change = () => { clock.off += 600_000; return 'ok'; }; await wave(id); let c = await cfg(id); assert.ok(Math.abs(c.reverifyAt - Date.now() - H1) < 5_000, '10분 걸린 단계 — 끝난 때부터 한 시간');
    clock.off += H1 + 60_000; await tickDone(id); c = await cfg(id); assert.ok(c.reverifiedAt); assert.equal(c.reverifyTries, 1);
    await wave(id); c = await cfg(id); assert.deepEqual([c.reverifiedAt, c.reverifyTries], [null, 0]); assert.deepEqual(states(id), { changed: 3 });
    const n = rows.map((t) => B.servers.get(t.ip).log.length); clock.off += H1 + 60_000; await tickDone(id); assert.ok(rows.every((t, i) => B.servers.get(t.ip).log.length > n[i]), '새 단계가 끝난 뒤 전부 한 번 더 본다'); assert.ok((await cfg(id)).reverifiedAt);
  });
});

test('⑤ 계속 닿지 않으면 1 · 4 · 16 · 64시간 간격으로 다섯 번까지만 본다', async () => {
  const { id, sv } = await dueOp('five', 1); sv[0].down = true; const gaps = [];
  await withClock(async () => {
    for (let i = 0; i < 9; i += 1) { const c = await cfg(id); if (c.reverifiedAt) break; clock.off += c.reverifyAt - Date.now() + 1_000; await tickDone(id); const d = await cfg(id); gaps.push(d.reverifiedAt ? 'end' : Math.round((d.reverifyAt - Date.now()) / H1)); }
  });
  assert.deepEqual(gaps, [1, 4, 16, 64, 'end']); assert.equal(gaps.length, R.REVERIFY_TRIES);
});

test('⑤ 엣지가 꺼져 있어도 · 저장이 실패해도 끝난 것으로 적지 않는다 — 사람이 멈춘 재검증은 자동으로 다시 돌지 않는다', async () => {
  const a = await dueOp('edgeoff', 2);
  db.run("UPDATE op_targets SET exec = 'edge:edge-w' WHERE op_id = ?", a.id);
  await withClock(async () => {
    clock.off = H1 + 60_000; await R.tick(); await until(() => E._peekForTest().length); E.takeEdgeJobs('edge-w', { startAck: true, tls: false, enc: true }); await until(() => !R.isRunning(a.id));
    let c = await cfg(a.id); assert.deepEqual([c.reverifiedAt, c.reverifyTries], [null, 1]); assert.match(row(a.id, a.rows[0]).detail, /재검증하지 못함\(결과를 받지 못함\)/);
    clock.off += H1 + 60_000; await R.tick(); await edgeTurn('edge-w'); await until(() => !R.isRunning(a.id)); c = await cfg(a.id); assert.ok(c.reverifiedAt); assert.match(row(a.id, a.rows[0]).detail, /재검증 통과/);
  });
  const b = await dueOp('dbfail', 1);
  await withClock(async () => { clock.off = H1 + 60_000; const undo = broken(/INSERT INTO attempt_holds/); try { await tickDone(b.id); } finally { undo(); } assert.deepEqual([(await cfg(b.id)).reverifiedAt, (await cfg(b.id)).reverifyTries], [null, 1]); });
  const h = await dueOp('human', 5, { batchSize: 1, concurrency: 1 });
  const base = B.chan('guest'); let n = 0; X._setChannelsForTest(() => ({ guest: { ...base, open: async (...x) => { n += 1; if (n === 2) R.stopOp(h.id); return base.open(...x); } } }));
  await withClock(async () => { clock.off = H1 + 60_000; await tickDone(h.id); assert.equal(n, 2); assert.ok((await cfg(h.id)).reverifiedAt, '사람이 멈췄다'); });
});

test('⑤ 사람이 예약 시각 전에 눌러 본 재검증은 예약을 지우지 않는다 — 때가 되면 전부 한 번 더 본다', async () => {
  const { id, logs } = await dueOp('early', 2);
  await withClock(async () => {
    clock.off = 600_000; const at = (await cfg(id)).reverifyAt; await verify(id, { re: true }); let c = await cfg(id); assert.deepEqual([c.reverifyAt, c.reverifiedAt, c.reverifyTries], [at, null, 0]);
    clock.off = H1 + 60_000; const n = logs(); await tickDone(id); assert.ok(logs().every((x, i) => x > n[i])); c = await cfg(id); assert.ok(c.reverifiedAt);
  });
});

test('⑤ 때가 된 뒤 사람이 먼저 눌러 전부 봤으면 예약은 끝난 것이다 — 틱이 다시 두드리지 않는다', async () => {
  const { id, logs } = await dueOp('byhand', 2);
  await withClock(async () => { clock.off = H1 + 60_000; await verify(id, { re: true }); const c = await cfg(id); assert.ok(c.reverifiedAt); assert.equal(c.reverifyTries, 1); const n = logs(); await tickDone(id); assert.deepEqual(logs(), n); });
});

test('⑤ 지금 볼 수 없는 서버뿐이면(다른 회차가 바꾸는 중) 뒤로 미루고, 볼 서버가 없으면 끝낸다', async () => {
  const { id, rows } = await dueOp('busy', 1); const b = await ready('busy-b', rows); const sv = B.servers.get(rows[0].ip); sv.change = () => { sv.down = true; return 'lost'; };
  await wave(b); assert.deepEqual(st(b, rows[0])[0], 'sent');   // 다른 회차가 바꾸다 결과를 모르게 됐다
  await withClock(async () => {
    clock.off = H1 + 60_000; const n = sv.log.length; await tickDone(id); let c = await cfg(id); assert.deepEqual([c.reverifiedAt, c.reverifyTries, sv.log.length], [null, 1, n], '옛 값으로 두드리지 않고 미룬다');
    db.run("UPDATE op_targets SET state = 'check' WHERE op_id = ?", id); clock.off += 2 * H1; await tickDone(id); c = await cfg(id); assert.ok(c.reverifiedAt, '볼 서버가 없다');
  });
});

/* ═══ ⑥ 짝 메모 · 다시 대기 ═══ */

test('⑥ 결과를 모르던 서버를 다른 통로가 바꿨으면, 검증에서 새 값이 거부될 때 그 사정을 메모에 적는다 — 짝이 그 계정을 바꾸지 않았으면 적지 않는다', async () => {
  for (const twinChanged of [true, false]) {
    await reset(); const tag = twinChanged ? 'tw' : 'two'; const b = lin(`${tag}-b`, { key: `bm:${tag}`, kind: 'bm-linux', channel: 'ssh' }); const g = lin(`${tag}-g`, { ip: b.ip }); b.twin = { key: g.key, name: g.name }; g.twin = { key: b.key, name: b.name };
    const sv = put(b, srv()); const id = await ready(tag, [b, g], { pilotCount: 1 }); sv.change = () => { sv.down = true; return 'lost'; };
    await wave(id); assert.equal(st(id, b)[0], 'sent'); sv.down = false;
    if (twinChanged) { sv.change = 'ok'; sv.acc.root = C[0]; await wave(id, { ackAttention: true }); assert.equal(st(id, g)[0], 'changed'); } else sv.acc.root = 'Reset-By-Hand-1!';
    age(B.HOUR); await verify(id); assert.deepEqual(st(id, b), ['check', 'verify-reject']);
    assert.equal(row(id, b).hint, twinChanged ? O.TWIN_HINT_MARK : null); assert.equal(row(id, b).detail.startsWith('같은 서버로 보이는 다른 통로('), twinChanged);
    sv.acc.root = await val(b.key, 'root', 'plan'); age(B.HOUR); await verify(id); assert.deepEqual(st(id, b), ['changed', '']); assert.equal(row(id, b).hint, null, '새 값이 확인됐으면 메모를 거둔다'); assert.equal(/다른 통로/.test(row(id, b).detail || ''), false);
  }
});

test('⑥ 짝이 로그인 계정까지 바꿔 이 통로가 들어가지도 못하면(결과 모름에 머문다) 그 사정을 메모에 적고, 확정되면 거둔다', async () => {
  for (const twinChanged of [true, false]) {
    await reset(); const tag = twinChanged ? 'via' : 'viano'; const b = lin(`${tag}-b`, { key: `bm:${tag}`, kind: 'bm-linux', channel: 'ssh' }); const g = lin(`${tag}-g`, { ip: b.ip }); b.twin = { key: g.key, name: g.name }; g.twin = { key: b.key, name: b.name };
    const sv = put(b, { acc: { ops: C[0], root: C[0] } }); const id = await ready(tag, [b, g], { pilotCount: 1, accounts: { linuxLogin: ['ops'], loginSelf: true } });
    const old = { ...sv.acc }; sv.change = (p) => { if (p.account !== 'root') return 'ok'; sv.suBroken = true; return 'lost'; };   // root 변경의 답을 못 받았고 · 확인할 길(su)도 막혔다
    await wave(id); assert.equal(st(id, b)[0], 'sent', JSON.stringify(st(id, b)));
    sv.change = 'ok'; sv.suBroken = false; sv.acc = { ...old };
    // 답이 없던 변경(su 가 거부됐을 수 있다)과 가리지 못한 확인 — root 의 실패가 둘일 수 있다. 짝도 같은 서버라 창이 지나야 넣는다(상한 2)
    if (twinChanged) { age(B.HOUR); await wave(id, { ackAttention: true }); assert.equal(st(id, g)[0], 'changed'); } else sv.acc.ops = 'Reset-By-Hand-1!';
    age(B.HOUR); await verify(id); assert.equal(st(id, b)[0], 'sent'); assert.equal(row(id, b).hint, twinChanged ? O.TWIN_HINT_MARK : null); assert.equal(row(id, b).detail.startsWith('같은 서버로 보이는 다른 통로('), twinChanged);
    await verify(id); assert.equal(row(id, b).hint, twinChanged ? O.TWIN_HINT_MARK : null, '인증 없이 기다리는 동안에도 남는다');
  }
});

test('⑥ 변경할 때의 점검에서 제외된 서버는 까닭을 고친 뒤 다시 대기로 돌릴 수 있다 — 점검부터 다시 한다 · 회차를 만들 때 · 사전 점검에서 제외된 서버는 받지 않는다', async () => {
  await reset(); const [a, b, c] = fleet('ex', 3); put(a, srv()); put(b, srv({ dir: ['root'] })); put(c, srv()); Object.assign(c, { channel: 'none', noChannel: 'powered-off' });
  const id = await ready('ex', [a, b, c]); assert.equal(st(id, c)[0], 'excluded'); const sv = B.servers.get(a.ip); sv.dir = ['root'];   // 사전 점검 뒤에 root 가 로컬 계정이 아니게 됐다
  await wave(id); assert.equal(st(id, a)[0], 'excluded'); assert.equal(sv.changed, undefined);
  const r = await R.retryTargets(id, [a.key, b.key, c.key]); assert.equal(r.reset, 1); assert.deepEqual([st(id, a), row(id, a).pre_state, row(id, a).wave], [['pending', ''], null, -1]);
  sv.dir = null; await precheck(id); await plan(id).catch(() => {}); await wave(id, { ackAttention: true }); assert.deepEqual(st(id, a), ['changed', '']);
});

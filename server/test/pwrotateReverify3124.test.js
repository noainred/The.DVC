import './_isolateConfig.js';
/**
 * pwrotateReverify3124.test.js — v3.141(4차 반증): 재검증이 **어느 서버의 어느 계정을** 보는가(runner 의 RECHECK · reverifyOf · settleReverify · rescheduleReverify · verifiable).
 *   ① 일부 계정만 바뀐 서버도 본다 — 통한 계정의 이름을 적고, 거부되면 표지를 남긴다  ② 보는 서버의 조건 — 상태 · 보낸 적 · 뒤 회차 · 원장의 표지  ③ 주기 재검증은 볼 서버를 보기 전에 끝나지 않는다
 * 왜: ‘변경됨’ 서버만 보던 판은 계정 하나만 바뀐 서버를 주기로도 단추로도 다시 확인하지 않았고(그 뒤 누가 그 비밀번호를 바꿔도 아무 말이 없었다), 포탈에 적지 못한 서버에 닿지도 못한 예약을 끝난 것으로 적었다.
 * 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwre3124', { source: 'live' });
const { O, R, X, L, db, C, HOUR, lin, put, reset, mk, row, st, age, precheck, plan, wave, verify, op } = B;
const T = await import('../src/pwrotate/targets.js'); const U = await import('../src/pwrotate/unsaved.js'); const Reg = await import('../src/bmstor/registry.js'); const { store } = await import('../src/store.js'); const snap0 = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = snap0; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const OTHER = 'Someone-Else-99!'; const VIA = (...extra) => ({ accounts: { linuxLogin: ['ops'], loginSelf: false, extra } });   // ops 로 들어가 su — root 와 extra 를 바꾼다
/** ops 로 들어가는 서버 — `no` 에 든 계정은 서버의 비밀번호 정책이 새 값을 거절한다. */
const half = (id, no = ['app'], o = {}) => { const t = lin(id); const accs = [...new Set(['root', 'ops', 'app', ...(o.more || [])])]; const sv = put(t, { acc: Object.fromEntries(accs.map((a) => [a, C[0]])), change: (p) => (no.includes(p.account) ? 'policy' : 'ok'), ...o }); return { t, sv }; };
const run = async (name, rows, extra) => { const o = await mk(name, rows, extra); await precheck(o.id); await plan(o.id); await wave(o.id); return o.id; };
const again = async (id) => (await R.verifiable(await op(id))).again;
const memo = (id, t) => row(id, t).detail || '';
const cfg = async (id) => { const c = (await op(id)).cfg; return [!!c.reverifiedAt, c.reverifyTries || 0]; };   // [끝났는가, 돌린 횟수]
/** 예약의 시각이 된 것처럼 틱을 한 번 돌리고 끝까지 기다린다. */
const tick = async (id) => { const { reverifyFrom } = (await op(id)).cfg; const at = Date.now() - 1000; db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifyFrom', ?) WHERE id = ?", at, reverifyFrom || at, id); const n = (await cfg(id))[1]; await R.tick(); for (let i = 0; i < 400; i += 1) { const c = await cfg(id); if (!R.isRunning(id) && (c[0] || c[1] > n)) return c; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('재검증이 끝나지 않는다'); };

/* ═══ ① 일부 계정만 바뀐 서버 ═══ */

test('① 계정 하나만 바뀐 서버도 재검증한다 — 바꾼 계정만 보고(거절된 계정은 건드리지 않는다), 통하면 이름을 밝혀 적고, 그 뒤 누가 비밀번호를 바꿨으면 거부됐다고 적고 표지를 남긴다 · 서버의 상태는 그대로다', async () => {
  await reset(); const { t, sv } = half('p-one'); const id = await run('일부만', [t], VIA('app'));
  assert.deepEqual(st(id, t), ['failed', 'policy-reject'], '전제'); assert.deepEqual(JSON.parse(row(id, t).accounts).map((a) => [a.account, a.state]), [['root', 'changed'], ['app', 'failed']], '전제'); assert.equal(await again(id), 1, '단추가 열린다');
  for (let i = 0; i < 2; i += 1) {   // 두 번 눌러도 메모는 하나다
    const n = sv.log.length; const r = await verify(id, { re: true }); assert.equal(r.started, 1); assert.deepEqual(sv.log.slice(n), ['guest:ops/1', 'guest:su root/?']); assert.match(memo(id, t), /^재검증 통과\(root\) \d{4}-\d\d-\d\dT\d\d:\d\dZ( · |$)/); assert.equal(memo(id, t).split('재검증 ').length, 2); assert.deepEqual(st(id, t), ['failed', 'policy-reject']);
  }
  sv.acc.root = OTHER; await verify(id, { re: true }); assert.match(memo(id, t), /^재검증 거부\(root\) — 바꾼 비밀번호로 로그인되지 않았습니다\(/); assert.doesNotMatch(memo(id, t), /재검증 통과/); assert.deepEqual(st(id, t), ['failed', 'policy-reject']); assert.equal(await L.isStale(t.key, 'root'), true);
  // 거부된 값은 다시 보내지 않는다 — 볼 계정이 남지 않았으므로 단추도 잠긴다
  age(HOUR); assert.equal(await again(id), 0); const n = sv.log.length; await assert.rejects(verify(id, { re: true }), (e) => e.status === 400 && /재검증할 서버가 없습니다/.test(e.message)); assert.equal(sv.log.length, n);
});

test('① 바꾼 계정이 여럿이면 저마다 본다 — 통한 계정은 다섯까지 적고, 일부만 통하면 거부된 계정과 통한 계정을 함께 적는다 · ‘변경됨’ 서버의 통과에는 이름을 붙이지 않는다', async () => {
  await reset({ perAccountTries: 3 }); const more = ['a1', 'a2', 'a3', 'a4', 'a5']; const { t, sv } = half('p-many', ['app'], { more }); const id = await run('여럿', [t], VIA(...more, 'app')); assert.deepEqual(st(id, t), ['failed', 'policy-reject'], '전제');
  const n = sv.log.length; await verify(id, { re: true }); assert.equal(sv.log.slice(n).filter((x) => / a\d\//.test(x)).length, 5); assert.equal(sv.log.slice(n).some((x) => x.includes('app')), false); const names = /^재검증 통과\(([^)]*)\)/.exec(memo(id, t))[1].split(', '); assert.equal(names.length, 5); assert.equal(new Set(names).size, 5);
  sv.acc.a2 = OTHER; age(HOUR); await verify(id, { re: true }); assert.match(memo(id, t), /재검증 거부\(a2\)/); assert.match(memo(id, t), /재검증 통과\([^)]*root[^)]*\)|재검증 통과\([^)]*a1[^)]*\)/); assert.doesNotMatch(/재검증 통과\(([^)]*)\)/.exec(memo(id, t))[1], /a2/); assert.equal(await again(id), 1, '나머지 계정은 계속 본다');
  const k = sv.log.length; await verify(id, { re: true }); const more2 = sv.log.slice(k); assert.equal(more2.some((x) => x.includes('su a2')), false, '거부된 값은 다시 보내지 않는다'); assert.equal(more2.filter((x) => / a\d\//.test(x)).length, 4); assert.match(memo(id, t), /재검증 거부\(a2\)/, '거부는 그대로 말한다');
  const w = half('p-whole', []); const whole = await run('모두', [w.t], VIA('app')); assert.deepEqual(st(whole, w.t), ['changed', '']); await verify(whole, { re: true }); assert.match(memo(whole, w.t), /^재검증 통과 \d{4}-/);
});

test('① 일부만 바뀐 서버에 닿지 못하거나 거쳐 들어갈 계정이 거부되면 통과라고도 거부라고도 하지 않는다 — 확인하지 못한 까닭을 적고 표지는 남기지 않는다', async () => {
  await reset(); const { t, sv } = half('p-down'); const id = await run('닿지 않음', [t], VIA('app')); sv.down = true; await verify(id, { re: true }); assert.match(memo(id, t), /재검증 확인 안 됨\(root\)/); assert.doesNotMatch(memo(id, t), /통과|거부/); assert.equal(await L.isStale(t.key, 'root'), false); assert.equal(await again(id), 1);
  sv.down = false; sv.acc.ops = OTHER; age(HOUR); const n = sv.log.length; await verify(id, { re: true }); assert.deepEqual(sv.log.slice(n), ['guest:ops/1']); assert.match(memo(id, t), /^재검증 확인 안 됨\(root\) — 로그인할 계정이나 앞 계정에서 멈춰/); assert.doesNotMatch(memo(id, t), /통과|거부/); assert.equal(await L.isStale(t.key, 'root'), false); assert.deepEqual(st(id, t), ['failed', 'policy-reject']);
});

/* ═══ ② 재검증이 볼 서버의 조건 ═══ */

test('② 바꾼 계정이 남아 있으면 상태와 상관없이 본다 — 결과를 모르는 서버(변경 보냄 · 검증 대기 · 확인 필요)와 도는 서버만 빼고 · 보낸 적이 없거나, 뒤 회차가 다시 바꿨거나, 원장이 그 값을 믿지 않으면 보지 않는다 · 단추의 수와 실제로 보는 서버가 같다', async () => {
  await reset({ perAccountTries: 3 }); const { t, sv } = half('p-cond'); const id = await run('조건', [t], VIA('app')); const seen = async () => { const n = await again(id); const r = await R.startVerify(id, { re: true }).catch((e) => { assert.equal(e.status, 400); return null; }); if (r) await r.done; assert.equal(r ? r.started : 0, n, '단추의 수 = 보는 서버'); return n; };
  const put1 = (set) => db.run(`UPDATE op_targets SET ${set} WHERE op_id = ? AND key = ?`, id, t.key);
  for (const [state, want] of [['failed', 1], ['unreachable', 1], ['mismatch', 1], ['excluded', 1], ['skipped', 1], ['pending', 1], ['changed', 1], ['running', 0], ['sent', 0], ['verify-pending', 0], ['check', 0]]) { put1(`state = '${state}'`); assert.equal(await seen(), want, state); put1("state = 'failed'"); }
  const at = row(id, t).sent_at; assert.ok(at); put1('sent_at = NULL'); assert.equal(await seen(), 0, '보낸 적이 없다'); put1(`sent_at = ${at}`);
  for (const why of [null, 'elsewhere', 'other-server']) { db.run('INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, ?, ?, ?, ?)', t.key, 'root', Date.now(), id, why); assert.equal(await seen(), 0, `표지 ${why}`); db.run('DELETE FROM ledger_stale'); }
  assert.equal(await seen(), 1); await R.closeOp(id); age(HOUR);
  const later = await run('뒤 회차', [t], VIA('app')); assert.deepEqual([st(later, t)[0], await seen(), await again(later)], ['failed', 0, 1], '뒤 회차가 다시 바꿨다 — 그 회차의 일이다'); void sv;
});

/* ═══ ③ 주기 재검증의 끝 ═══ */

test('③ 바꾼 서버가 모두 ‘일부만’ 이어도 주기 재검증이 돌고, 닿지 못한 서버가 남았으면 끝난 것으로 적지 않는다 — 닫은 회차도 같다 · 거부되면 끝난 것이다', async () => {
  await reset({ reverifyHours: 24 }); const a = half('q-a'); const b = half('q-b'); const id = await run('주기', [a.t, b.t], VIA('app')); assert.deepEqual([st(id, a.t)[0], st(id, b.t)[0]], ['failed', 'failed'], '전제'); await R.closeOp(id); age(25 * HOUR);
  b.sv.down = true; assert.deepEqual(await tick(id), [false, 1], '한 대가 남았다'); assert.match(memo(id, a.t), /^재검증 통과\(root\)/); assert.match(memo(id, b.t), /재검증 확인 안 됨\(root\)/);
  b.sv.down = false; const n = a.sv.log.length; age(HOUR); assert.deepEqual(await tick(id), [true, 2]); assert.equal(a.sv.log.length, n, '이미 본 서버에는 다시 로그인하지 않는다'); assert.match(memo(id, b.t), /^재검증 통과\(root\)/);
  const c = half('q-c'); const two = await run('거부', [c.t], VIA('app')); c.sv.acc.root = OTHER; age(25 * HOUR); assert.deepEqual(await tick(two), [true, 1]); assert.match(memo(two, c.t), /^재검증 거부\(root\)/);
});

test('③ 주기 재검증이 끝난 뒤 ‘미변경’ 으로 정리된 서버 — 다른 계정이 바뀌어 있으면 다시 예약해 본다 · 바뀐 계정이 없으면 예약하지 않는다', async () => {
  const mute = (sv) => { sv.change = (p) => (p.account === 'app' ? 'lost-same' : 'ok'); sv.su = (a, pw) => (a === 'app' ? 'error' : sv.acc[a] === pw ? 'ok' : 'reject'); };   // app 은 바뀌었는지 끝내 모른다
  await reset({ reverifyHours: 24 }); const { t, sv } = half('r-late', []); mute(sv); const id = await run('늦은 정리', [t], VIA('app')); assert.equal(st(id, t)[0], 'sent', '전제'); assert.equal(await again(id), 0); age(25 * HOUR); assert.deepEqual(await tick(id), [true, 1], '볼 서버가 없어 끝났다');
  await R.resolveUnchanged(id, t.key); assert.deepEqual(st(id, t), ['failed', 'manual']); const c = (await op(id)).cfg; assert.equal(c.reverifiedAt ?? null, null); assert.ok(c.reverifyAt > Date.now()); assert.equal(await again(id), 1); age(HOUR); await tick(id); assert.match(memo(id, t), /^재검증 통과\(root\)/);
  const u = half('r-none', []); u.sv.change = () => 'lost-same'; u.sv.su = (a, pw) => (pw === C[0] ? 'ok' : 'error'); const no = await run('바뀐 계정 없음', [u.t], VIA()); assert.ok(['sent', 'verify-pending'].includes(st(no, u.t)[0]), '전제'); age(25 * HOUR); await tick(no); await R.resolveUnchanged(no, u.t.key); assert.equal((await cfg(no))[0], true, '볼 것이 없다'); assert.equal(await again(no), 0);
});

/* ── 포탈에 적지 못한 ‘확인 필요’ 서버 ── */

const REG = path.join(B.tmp, 'bm-storage.json');
/** 서버 등록부에 root 로 등록된 서버 — 회차는 admin 으로 들어가 root 와 app(과 extra)을 바꾼다. app 은 남이 바꿔 둔 값이라 거부되고(확인 필요 — `whole` 이면 app 도 바뀌어 ‘변경됨’), root 는 등록부가 가득 차 적지 못한다. */
async function unsavedCheck(host, { whole = false, extra = [], ...settings } = {}) {
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); await reset({ credSync: true, reverifyHours: 24, perAccountTries: 3, ...settings }); R._setExecNowForTest();
  fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }] })); store.snapshot = { ...snap0, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vms: [], vcenters: [{ id: 'vc1', status: 'connected', instanceUuid: 'U-1' }] };
  const r = Reg.saveBmServer({ name: 's1', host, os: 'linux', port: 22, username: 'root', password: C[0], mounts: ['/'], vcenterId: 'vc1', enabled: true }); assert.ok(r.ok, r.reason);
  const sv = { acc: Object.fromEntries(['root', 'admin', 'app', ...extra].map((a) => [a, C[0]])), probe: { escalation: 'sudo-nopasswd' }, noDirect: ['root'], log: [], change: (p) => { if (whole || p.account !== 'app') return 'ok'; sv.acc.app = OTHER; return 'lost-same'; } }; B.servers.set(host, sv); const { rows } = await T.loadTargets('os'); const t = rows.find((x) => x.ip === host); assert.ok(t, '대상 목록에 있다');
  const o = await O.createOp({ campaign: `적지 못함 ${host}`, kind: 'os', method: 'random', candidates: C.slice(0, 2), accounts: { linuxLogin: ['admin'], root: true, loginSelf: false, extra: [...extra, 'app'] }, pilotCount: 5, scope: { keys: [t.key] } }, { by: 'alice' }); await precheck(o.id); await plan(o.id);
  const mv = fs.renameSync; fs.renameSync = (a, b) => { if (b === REG && sv.acc.root !== C[0]) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); }; const err = [console.warn, console.error]; console.warn = console.error = () => {}; try { await wave(o.id, { ackAttention: true }); } finally { fs.renameSync = mv; [console.warn, console.error] = err; }
  assert.equal(st(o.id, t)[0], whole ? 'changed' : 'check', '전제 — app 이 거부됐다'); const saved = () => Reg.listBmServersRaw().find((s) => s.host === host).password; assert.equal(saved(), C[0], '전제 — root 의 새 값을 적지 못했다'); U.forgetView(o.id); assert.equal((await O.opView(o.id)).unsaved.again, 1, '전제'); age(25 * HOUR);
  return { id: o.id, t, sv, saved };
}

test('③ 바꾼 값을 포탈에 적지 못한 ‘확인 필요’ 서버도 단추의 수에 들고, 주기 재검증은 그 서버에 닿을 때까지 끝나지 않는다 — 닿으면 그 값을 저장하고 통한 계정의 이름을 적는다 · ‘변경됨’ 이면서 적지 못한 서버를 두 번 세지 않는다', async () => {
  assert.equal(await again((await unsavedCheck('10.7.4.3', { whole: true })).id), 1);
  const { id, t, sv, saved } = await unsavedCheck('10.7.4.1'); assert.equal(await again(id), 1);
  sv.down = true; assert.deepEqual(await tick(id), [false, 1], '닿지 못했다'); assert.equal(saved(), C[0]); U.forgetView(id); assert.equal((await O.opView(id)).unsaved.again, 1);
  sv.down = false; age(HOUR); assert.deepEqual(await tick(id), [true, 2]); assert.equal(saved(), sv.acc.root, '저장했다'); assert.notEqual(saved(), C[0]); assert.equal(st(id, t)[0], 'check', 'app 은 아직 확인이 필요하다'); assert.match(memo(id, t), /재검증 통과\(root\) \d{4}-/); U.forgetView(id); assert.equal(await again(id), 0);
});

test('③ 포탈에 적지 못한 계정이 있는 서버는 재검증이 그 계정만 본다 — 그래서 그 계정에 쌓인 실패만 시도 창을 기다리게 하고, 다른 계정에 쌓인 것은 막지 않는다', async () => {
  const { id, t, sv, saved } = await unsavedCheck('10.7.4.4', { extra: ['svc'] }); const no = (a) => { for (let i = 0; i < 4; i += 1) db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?, ?, ?, ?, 'reject', 'op-x')", Date.now(), t.key, a, `${'w'.repeat(24)}${i}`); };
  assert.deepEqual(L.changedHere(db, id, t.key), ['root', 'svc'], '전제 — svc 도 바뀌어 확인됐다'); no('root'); const n = sv.log.length; await assert.rejects(R.startVerify(id, { re: true }), (e) => e.status === 400 && e.waiting === 1); assert.equal(sv.log.length, n); db.run('DELETE FROM attempts');
  no('svc'); const r = await verify(id, { re: true }); assert.deepEqual([r.started, r.waiting], [1, 0]); assert.equal(sv.log.slice(n).some((x) => x.includes('svc')), false, '보내지도 않는다'); assert.equal(saved(), sv.acc.root, '저장했다');
});

test('③ 그 서버가 시도 창을 기다리느라 이번에는 볼 것이 하나도 없어도(앞선 확인의 답을 받지 못함) 예약을 끝난 것으로 적지 않는다', async () => {
  const { id, t, sv, saved } = await unsavedCheck('10.7.4.2'); const fp = await L.fingerprint(sv.acc.root); db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'b-x', 'op-other', ?, 'root', ?, 'verify')", Date.now(), t.key, fp);
  const n = sv.log.length; assert.deepEqual(await tick(id), [false, 1]); assert.equal(sv.log.length, n, '보내지 않았다'); db.run('DELETE FROM attempt_holds'); assert.deepEqual(await tick(id), [true, 2]); assert.equal(saved(), sv.acc.root);
});

test('③ 대조만 하고 인증에는 넣지 않은 값은 ‘보냈는데 답을 모르는 값’ 으로 적지 않는다 — 대조 도구가 없고 su 가 묻지 않으면 그 까닭만 적고, 서버 설정을 고친 뒤 다시 누르면 통과한다', async () => {
  await reset({ reverifyHours: 24 }); const { t, sv } = half('q-hash', [], { sudo: 'ok', hash: 'unknown', probe: { sudoAsk: 'ops' } }); const id = await run('대조 못 함', [t], VIA()); assert.deepEqual(st(id, t), ['changed', ''], '전제');
  const left = () => db.all('SELECT account FROM reverify_sent WHERE key = ?', t.key).map((r) => r.account); const SEQ = ['guest:ops/1', 'guest:hash root', 'guest:su root/?'];
  sv.su = () => 'pw-unasked'; age(25 * HOUR); let n = sv.log.length; await tick(id); assert.deepEqual(sv.log.slice(n), SEQ); assert.match(memo(id, t), /재검증 확인 안 됨\(root\) — 서버가 비밀번호를 묻지 않고/); assert.deepEqual(left(), []);
  sv.su = undefined; age(HOUR); n = sv.log.length; await verify(id, { re: true }); assert.deepEqual(sv.log.slice(n), SEQ); assert.match(memo(id, t), /^재검증 통과 /); assert.deepEqual([st(id, t), left()], [['changed', ''], []]);
  // su 에 넣은 값은 그대로 ‘보낸 값’ 이다 — 답을 받지 못했으면 남는다
  sv.su = () => 'cut'; age(HOUR); await verify(id, { re: true }); assert.deepEqual(left(), ['root']);
});

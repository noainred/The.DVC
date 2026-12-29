import './_isolateConfig.js';
/**
 * pwrotateTried3124.test.js — v3.141(4차 반증): 비밀번호를 **넣어 본 기록**이 다음에 무엇을 보내는지 정하는 자리(holds.js · ledger.autoHold · runner.overTried · ops.pickTries).
 *   ① 장비가 받아들인 값 — 그 뒤의 실패는 비밀번호의 일이 아니다  ② 자동 재검증이 답을 받지 못한 값을 다시 보내지 않는다  ③ 사람이 누른 재검증의 횟수  ④ 틀린 값에 답 없이 끊는 서버
 * 서버 · 장비는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwtried3124', { source: 'live' });
const { O, R, X, L, db, C, HOUR, lin, win, idr, put, reset, mk, row, st, pre, age, precheck, plan, wave, verify, op, edgeTurn } = B;
const Rec = await import('../src/pwrotate/records.js'); const { hostSeat } = await import('../src/pwrotate/seats.js'); const { createWinrmChannel } = await import('../src/pwrotate/chWinrm.js'); const { createIdracChannel } = await import('../src/pwrotate/chIdrac.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const err = (o, m = 'x') => Object.assign(new Error(m), o);
const wrote = (key) => [...db.all('SELECT account, result AS r FROM attempts WHERE key = ? ORDER BY id', key), ...db.all('SELECT account, kind AS r FROM attempt_holds WHERE key = ? ORDER BY id', key)].map((x) => `${x.account}:${x.r}`);
const VIA = { accounts: { linuxLogin: ['ops'], loginSelf: false } };         // ops 로 들어가 su — root 만 바꾼다
const ROOT = { accounts: { linuxLogin: ['root'] } };
const ready = async (name, rows, extra) => { const o = await mk(name, rows, extra); await precheck(o.id); await plan(o.id); return o.id; };
/** 재검증 예약의 시각을 지금으로 당겨 틱을 한 번 돌리고, 그 회차가 끝날 때까지 기다린다. */
const tick = async (id) => { db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifyFrom', ?) WHERE id = ?", Date.now() - 1000, Date.now() - 1000, id); const n = (await op(id)).cfg.reverifyTries || 0; await R.tick(); for (let i = 0; i < 400; i += 1) { const c = (await op(id)).cfg; if (!R.isRunning(id) && (c.reverifiedAt || (c.reverifyTries || 0) > n)) return c; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('자동 재검증이 끝나지 않음(시험)'); };

/* ═══ ① 장비가 받아들인 값 ═══ */

test('① 로그인은 됐는데 그 뒤에 멈춘 WinRM · 쓰기 권한이 없는 iDRAC(403) — 받아들인 값을 ‘맞음’ 으로 적고, 다음 창에 그 값부터 보낸다(틀린 후보를 앞에 세우지 않는다) · 맞았는지 모르는 500 · 503 · 보낸 뒤의 시한은 그대로 모름이다', async () => {
  const OK = C[0]; const BAD = C[1]; let how = ''; const got = [];
  const winRun = async (o) => {
    got.push(o.password === OK ? '맞는값' : '틀린값'); if (how === 'lost') throw err({ kind: 'timeout', passwordSent: true }, '시한 초과');
    if (o.password !== OK) throw err({ kind: 'auth-rejected' }, '401'); if (how === 'shell') throw err({ kind: 'fault', afterLogin: true }, 'The maximum number of concurrent shells for this user has been exceeded'); if (how === 'late') throw err({ kind: 'timeout', afterLogin: true }, '시한 초과');
    return { stdout: 'PWR hello\r\n' };
  };
  const fetchId = async (url, o) => {
    const [, p] = Buffer.from(o.headers.Authorization.slice(6), 'base64').toString().split(/:(.*)/s); const ans = (status, json) => ({ status, url, headers: new Map(), json: async () => json }); got.push(p === OK ? '맞는값' : '틀린값');
    if (how === '500' || how === '503') return ans(Number(how), null); if (p !== OK) return ans(401, {}); if (how === '403') return ans(403, {});
    return url.endsWith('/Accounts') ? ans(200, { Members: [{ '@odata.id': '/redfish/v1/AccountService/Accounts/2' }] }) : ans(200, { UserName: 'root' });
  };
  const box = async () => { await reset(); X._setChannelsForTest(() => ({ winrm: createWinrmChannel({ _run: winRun }), idrac: createIdracChannel({ _fetch: fetchId, settleMs: 0 }) })); };
  const turn = async (id, h) => { how = h; got.length = 0; await precheck(id); return [...new Set(got)]; };
  for (const h of ['shell', 'late']) {
    await box(); const t = { ...win(`t-${h}`), key: `bm:t-${h}`, kind: 'bm-windows', channel: 'winrm', port: 5986 }; const { id } = await mk(`WinRM ${h}`, [t], { candidates: [OK, BAD], accounts: { winLogin: ['Administrator'], loginSelf: true, root: false } });
    assert.deepEqual(await turn(id, h), ['맞는값']); assert.equal(pre(id, t)[0], 'unreachable', h); assert.deepEqual(wrote(t.key), ['Administrator:ok'], `${h} — 답을 가리지 못한 것이 아니다`);
    age(HOUR); assert.deepEqual(await turn(id, ''), ['맞는값'], `${h} — 다음 창에 틀린 후보를 먼저 넣지 않는다`);
  }
  const dev = async (h) => { await box(); const t = idr(`t-${h}`, 'root'); const { id } = await mk(`iDRAC ${h}`, [t], { kind: 'idrac', candidates: [OK, BAD], accounts: { device: 'root' } }); const first = await turn(id, h); return { t, id, first, said: wrote(t.key) }; };
  { const { id, first, said, t } = await dev('403'); assert.deepEqual([first, said, pre(id, t)[0]], [['맞는값'], ['root:ok'], 'unreachable']); age(HOUR); assert.deepEqual(await turn(id, ''), ['맞는값']); }
  { const t = idr('t-ask', 'root'); how = '403'; const r = await createIdracChannel({ _fetch: fetchId, settleMs: 0 }).validate({ ...t, host: t.ip }, 'root', OK, {}); assert.deepEqual(r, { login: 'error', sent: true, accepted: true }, '확인만 하는 길도 같은 답을 준다'); }
  for (const h of ['500', '503']) { const { first, said } = await dev(h); assert.deepEqual([first, said], [['맞는값'], ['root:unclear']], `${h} — 서버가 바쁘다는 답은 값에 대해 말한 것이 없다`); }
  await box(); const t = { ...win('t-lost'), key: 'bm:t-lost', kind: 'bm-windows', channel: 'winrm', port: 5986 }; const { id } = await mk('WinRM lost', [t], { candidates: [OK, BAD], accounts: { winLogin: ['Administrator'], loginSelf: true, root: false } }); await turn(id, 'lost'); assert.deepEqual(wrote(t.key), ['Administrator:login'], '보낸 뒤 답이 없다 — 맞았는지 모른다');
});

/* ═══ ② 자동 재검증 ═══ */

test('② 자동 재검증은 이미 넣어 봤는데 통했다는 답이 없는 값을 다시 보내지 않는다 — 다른 회차의 점검이 넣은 것도 · 거부라고 말하지 않는 서버도 · 답이 사라진 것도 · 그 뒤 그 값이 통했으면 풀린다 · 사람이 누른 재검증은 보낸다', async () => {
  const run = async (name, { answer, later = null, forget = 0 }) => {
    await reset({ reverifyHours: 24, perAccountTries: 3, perTargetTries: 5 }); const t = lin(`a-${name}`); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); const one = await ready(`앞 ${name}`, [t], VIA); await wave(one); assert.equal(st(one, t)[0], 'changed'); await R.closeOp(one); const V = sv.acc.root; age(HOUR);
    sv.su = answer; const other = (await mk(`뒤 ${name}`, [t], VIA)).id; await precheck(other); await R.closeOp(other); assert.ok(sv.log.at(-1).startsWith('guest:su root/'), '전제 — 점검이 root 의 지금 값을 su 로 넣었다'); if (forget) age(forget);
    if (later) await later(t, sv, V); const n = sv.log.length; const c = await tick(one); return { t, sv, one, went: sv.log.slice(n), done: !!c.reverifiedAt };
  };
  for (const [name, answer] of [['reject', () => 'reject'], ['mute', () => 'error'], ['silent', () => 'timeout']]) {
    const { t, sv, one, went, done } = await run(name, { answer }); assert.deepEqual([went.filter((x) => x.includes('su root')), done], [[], true], `${name} — 자동으로 또 넣지 않고 끝낸다`); assert.equal(st(one, t)[0], 'changed'); assert.match(row(one, t).detail, /재검증 안 함\(root\) — 앞서 거부됐거나 확인되지 않은 값이라 주기 재검증이 보내지 않았습니다/);
    sv.su = null; const n = sv.log.length; await verify(one, { re: true }); assert.equal(sv.log.slice(n).filter((x) => x.includes('su root')).length, 1, '사람이 누르면 보낸다'); assert.match(row(one, t).detail, /재검증 통과/);
  }
  // 서버가 맞다고 밝힌 뒤 다른 확인을 더 요구한 것(두 단계 인증)은 ‘확인되지 않은 값’ 이 아니다 — 계정이 잠겼다는 답은 맞다는 뜻이 아니다
  //   sudo 에 그 값을 물어 답이 없던 것도 그 값의 로그인이 틀렸다는 뜻이 아니다
  for (const [kind, n] of [['more', 1], ['told', 0], ['sudo', 1]]) {
    await reset({ reverifyHours: 24 }); const t = lin(`a-${kind}`); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); const one = await ready(`앞 ${kind}`, [t], VIA); await wave(one); await R.closeOp(one); age(HOUR); db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'b-x', 'op-x', ?, 'root', ?, ?)", Date.now(), t.key, await L.fingerprint(sv.acc.root), kind);
    const at = sv.log.length; await tick(one); assert.equal(sv.log.slice(at).filter((x) => x.includes('su root')).length, n, kind);
  }
  // 창이 지나도 같다(값에 대한 사실이지 횟수의 일이 아니다) · 그 뒤 그 값이 통했으면 보낸다
  assert.deepEqual((await run('old', { answer: () => 'error', forget: 5 * HOUR })).went.filter((x) => x.includes('su root')), []);
  const back = await run('back', { answer: () => 'error', later: async (t, sv) => { age(HOUR); sv.su = null; const o = (await mk('풀림', [t], VIA)).id; await precheck(o); await R.closeOp(o); assert.equal(pre(o, t)[0], 'pending', '전제 — 그 값으로 다시 통했다'); } }); assert.equal(back.went.filter((x) => x.includes('su root')).length, 1); assert.match(row(back.one, back.t).detail, /재검증 통과/);
});

test('② 재검증이 보냈는데 통과를 확인하지 못한 값은 답 없던 시도의 기록이 정리된 뒤(이틀)에도 자동으로 다시 보내지 않는다 — 사람이 누르면 보내고, 통하면 풀린다', async () => {
  await reset({ reverifyHours: 24, perAccountTries: 3 }); const t = lin('a-kept'); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); const one = await ready('앞 kept', [t], VIA); await wave(one); await R.closeOp(one); age(HOUR); const roots = (n) => sv.log.slice(n).filter((x) => x.includes('su root')).length;
  sv.su = () => 'error'; await verify(one, { re: true }); assert.ok(wrote(t.key).includes('su:root:verify'), '전제'); age(72 * HOUR); const x = lin('a-else'); put(x, { acc: { root: C[0], ops: C[0] } }); const o = (await mk('다른 서버', [x], VIA)).id; await precheck(o); await R.closeOp(o); assert.equal(wrote(t.key).some((v) => v.endsWith(':verify')), false, '전제 — 정리됐다');
  sv.su = null; let n = sv.log.length; await tick(one); assert.equal(roots(n), 0); assert.match(row(one, t).detail, /재검증 안 함\(root\)/); n = sv.log.length; await verify(one, { re: true }); assert.equal(roots(n), 1); assert.match(row(one, t).detail, /재검증 통과/); assert.equal(db.get('SELECT COUNT(*) AS n FROM reverify_sent WHERE key = ?', t.key).n, 0);
});

/** 같은 서버를 가리키는 등록 줄(다른 통로) — 두 줄이 서로를 짝으로 안다. */
const mate = (t) => { const u = { ...t, key: `bm:${t.moref}`, reg: `bm:${t.moref}`, kind: 'bm-linux', channel: 'ssh', moref: '', twin: { key: t.key, name: t.name, hostName: '' } }; t.twin = { key: u.key, name: u.name, hostName: '' }; return u; };

test('② 같은 서버의 다른 기록이 넣어 본 값도 같다 — 다른 통로로 등록된 줄의 점검이 답을 받지 못했거나 거부됐으면, 이 기록의 자동 재검증이 그 값을 또 보내지 않는다(짝 표가 없던 판이 만든 회차도) · 다른 서버의 기록 · 이제는 다른 서버인 앞의 짝은 보지 않는다', async () => {
  for (const [how, say, sent] of [['답 없음', 'error', 0], ['거부', 'reject', 0], ['표 없음', 'error', 0], ['앞의 짝', 'error', 1], ['다른 서버', 'error', 1]]) { const same = how !== '다른 서버';
    await reset({ reverifyHours: 24 }); const t = lin(`tw-${how}`); const u = same ? mate(t) : lin('tw-else'); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); if (!same) put(u, sv); const one = await ready(`앞 기록 ${how}`, [t], VIA); await wave(one); assert.equal(st(one, t)[0], 'changed', '전제'); await R.closeOp(one); age(HOUR);
    const V = sv.acc.root; const hand = 'By-Hand-0009!'; sv.acc.root = hand; sv.su = (a, pw) => (pw === hand ? 'ok' : say); const o = (await mk(`다른 기록 ${how}`, [u], { ...VIA, candidates: [C[0], V] })).id; await precheck(o); await R.closeOp(o); assert.ok(wrote(u.key).includes(say === 'error' ? 'su:root:unclear' : 'su:root:reject'), '전제 — 그 줄의 답'); if (how === '표 없음') db.run('DELETE FROM twins'); if (how === '앞의 짝') assert.ok(db.run('UPDATE twins SET cur = 0').changes > 0, '전제');
    const n = sv.log.length; await tick(one); assert.equal(sv.log.slice(n).filter((x) => x.includes('su root')).length, sent, how);
  }
});

test('② 지금 값이 되기 전에 넣어 본 것은 치지 않는다 — 다른 통로의 점검이 먼저 넣어 거부됐던 값으로 나중에 바꾼 서버도 자동으로 다시 확인한다(해시 대조로 확정해 ‘맞음’ 기록이 없는 서버)', async () => {
  const V = 'Single#Value-0123'; await reset({ reverifyHours: 24 }); const t = lin('a-before'); const u = mate(t); const sv = put(t, { acc: { root: C[0], ops: C[0] }, hash: true, probe: { escalation: 'sudo-nopasswd' } }); const o = (await mk('다른 통로', [u], { ...ROOT, candidates: [V] })).id; await precheck(o); await R.closeOp(o); assert.deepEqual(wrote(u.key), ['root:reject'], '전제'); age(HOUR);
  const one = (await mk('단일 값', [t], { ...VIA, method: 'single', singleScope: 'all' })).id; await precheck(one); await plan(one, { single: { values: { '*': V } } }); await wave(one); assert.deepEqual([st(one, t)[0], sv.acc.root, wrote(t.key).some((x) => x.includes('root'))], ['changed', V, false], '전제'); await R.closeOp(one); age(HOUR);
  const fp = await L.fingerprint(V); const no = await L.autoHold(t.key, new Set(), 'linux', [u.key]); assert.deepEqual([no('root', fp, true), no('root', fp, false)], [false, true], '확정한 시각과 견주는 것은 지금 값뿐이다');
  const n = sv.log.length; await tick(one); assert.ok(sv.log.slice(n).includes('guest:hash root')); assert.match(row(one, t).detail, /재검증 통과/);
});

/* ═══ ③ 사람이 누른 재검증의 횟수 ═══ */

const tired = (e) => { assert.deepEqual([e.status, e.waiting, e.moving], [400, 1, 0], e.message); assert.match(e.message, /^서버 1대는 방금 로그인이 거부됐거나 답을 받지 못했습니다 — 계정이 잠기지 않게 시도 창이 지난 뒤에 다시 확인합니다$/); return true; };
/** 사람이 `times` 번 누른다 — 거부돼 ‘확인 필요’ 가 된 서버는 ‘검증’ 으로 다시 본다. */
const press = async (id, t, times) => { for (let i = 0; i < times; i += 1) try { await verify(id, { re: st(id, t)[0] === 'changed' }); } catch (e) { tired(e); } };
const roots = (sv) => sv.log.filter((x) => x.includes('su root')).length;

test('③ 사람이 재검증을 몇 번 누르든 한 시도 창에서 그 계정에 쌓이는 실패는 상한보다 하나 많은 데서 멈춘다 — 다른 회차의 점검이 이미 쓴 횟수까지 센다 · 거부라고 말하는 서버도 말하지 않는 서버도 · 창이 지나면 다시 보낸다', async () => {
  for (const cap of [1, 2, 3]) for (const answer of ['reject', 'error', 'timeout']) {
    await reset({ perAccountTries: cap, perTargetTries: cap + 2 }); const t = lin(`g-${cap}-${answer}`); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); const one = await ready(`앞 ${cap}`, [t], VIA); await wave(one); assert.equal(st(one, t)[0], 'changed', '전제'); await R.closeOp(one); age(HOUR);
    sv.su = () => answer; const other = (await mk(`뒤 ${cap}`, [t], VIA)).id; sv.log = []; for (let i = 0; i < 2; i += 1) await precheck(other); await R.closeOp(other); const used = roots(sv); assert.ok(used >= 1 && used <= cap, `전제 — 점검은 상한 안이다(${used})`);
    await press(one, t, 6); assert.ok(roots(sv) <= cap + 1, `상한 ${cap} · ${answer}: root 에 ${roots(sv)}번`); assert.ok(roots(sv) > used, '점검을 돌렸다는 까닭으로 한 번도 보내지 않는 것은 아니다');
    age(HOUR); sv.su = null; const n = roots(sv); await press(one, t, 1); assert.equal(roots(sv), n + 1, '창이 지났다'); assert.equal(st(one, t)[0], 'changed'); assert.match(row(one, t).detail, /재검증 통과/);
  }
});

test('③ 세는 것은 재검증이 보낼 계정뿐이고, 맞은 뒤의 실패만이다 — 다른 계정에 쌓인 거부 · 맞기 전의 실패 · 로그인 계정이 sudo 에서 쌓은 것은 막지 않는다 · 거쳐 들어갈 계정과 root 에 쌓인 것(su · 직접 · sudo)은 막는다 · 여럿이면 그 서버만 기다린다', async () => {
  await reset({ perAccountTries: 2 }); const [a, b] = [lin('g-who-a'), lin('g-who-b')]; const sa = put(a, { acc: { root: C[0], ops: C[0] } }); const sb = put(b, { acc: { root: C[0], ops: C[0] } }); const id = await ready('누구의 횟수', [a, b], VIA); await wave(id); assert.deepEqual([st(id, a)[0], st(id, b)[0]], ['changed', 'changed'], '전제');
  const fp = 'x'.repeat(24); const clear = () => { db.run('DELETE FROM attempts'); db.run('DELETE FROM attempt_holds'); }; let k = 0;
  const no = (account, n, ts = Date.now()) => { for (let i = 0; i < n; i += 1) { k += 1; db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,'reject','op-x')", ts, a.key, account, `${fp}${k}`); } }; const yes = (account, ts = Date.now()) => db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,'ok','op-x')", ts, a.key, account, fp);
  const hold = (account, kind, n, ts = Date.now()) => { for (let i = 0; i < n; i += 1) db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'b-x', 'op-x', ?, ?, ?, ?)", ts, a.key, account, fp, kind); };
  const go = async (what, want) => { const n = [sa.log.length, sb.log.length]; const r = await verify(id, { re: true }); assert.deepEqual([r.started, r.waiting, sa.log.length > n[0], sb.log.length > n[1]], want ? [2, 0, true, true] : [1, 1, false, true], what); clear(); };
  await go('아무것도 없다', true);
  no('other', 9); hold('other', 'login', 9); await go('재검증이 보내지 않는 계정', true);
  no('su:root', 2); await go('상한까지는 한 번 더 보낸다', true);
  no('su:root', 3); await go('su 로 거부된 root', false); no('root', 3); await go('직접 로그인이 거부된 root 도 같은 횟수다', false); no('root', 1); no('su:root', 1); hold('su:root', 'unclear', 1); await go('섞여도 하나로 센다', false);
  no('ops', 3); await go('거쳐 들어갈 계정', false); hold('ops', 'login', 3); await go('답이 없던 것도', false);
  hold('su:root', 'sudo', 3); await go('sudo 에 물어 root 에 쌓인 것', false); hold('ops', 'sudo', 9); await go('로그인 계정이 sudo 에서 쌓은 것 — 그 값은 맞다', true);
  no('su:root', 9, Date.now() - 1000); yes('su:root'); await go('맞기 전의 실패는 0 으로 돌아갔다', true); yes('su:root', Date.now() - 1000); no('su:root', 3); await go('맞은 뒤의 실패', false);
  no('su:root', 9, Date.now() - HOUR); hold('su:root', 'unclear', 9, Date.now() - HOUR); await go('시도 창 밖', true);
  no('su:root', 3); await assert.rejects(R.startVerify(id, { re: true, keys: [a.key] }), tired); clear();
});

test('③ 같은 서버의 다른 기록에 쌓인 실패도 센다 — 그 기록에서 맞은 뒤의 것만 · 재검증에서 거부돼 ‘확인 필요’ 가 된 서버를 다시 검증할 때도 같고, 단추의 수가 실행과 같다', async () => {
  await reset({ perAccountTries: 2 }); const t = lin('g-tw'); const u = mate(t); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); const id = await ready('다른 기록의 횟수', [t], VIA); await wave(id); assert.equal(st(id, t)[0], 'changed', '전제');
  const fp = 'y'.repeat(24); const now = Date.now(); const no = (n, ts) => { for (let i = 0; i < n; i += 1) db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,'su:root',?,'reject','op-x')", ts, u.key, `${fp}${i}`); }; const hold = (n, ts, key = u.key) => { for (let i = 0; i < n; i += 1) db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'b-x', 'op-x', ?, 'su:root', ?, 'unclear')", ts, key, fp); }; const clear = () => { db.run('DELETE FROM attempts'); db.run('DELETE FROM attempt_holds'); };
  clear(); no(3, now); await assert.rejects(R.startVerify(id, { re: true }), tired); clear(); no(1, now); hold(2, now); await assert.rejects(R.startVerify(id, { re: true }), tired);
  db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,'su:root',?,'ok','op-x')", now + 5, u.key, fp); await verify(id, { re: true }); assert.match(row(id, t).detail, /재검증 통과/, '그 기록에서 맞았으면 함께 0 이다'); clear();
  // 이 기록에서 맞은 뒤에 남은 다른 기록의 보류는 그대로 센다(그 줄의 것은 그 줄에서 맞았을 때 지워진다) — 시각이 앞선 것만 뺀다
  hold(3, now - 5000); db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,'su:root',?,'ok','op-x')", now, t.key, fp); await verify(id, { re: true }); clear(); hold(3, now); db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,'su:root',?,'ok','op-x')", now - 5000, t.key, fp); await assert.rejects(R.startVerify(id, { re: true }), tired); clear();
  //   이 기록의 보류는 이 기록에서 맞았을 때 지워진다 — 남아 있는 것은 그 뒤의 실패다(시도 줄이 늦게 적혀 맞은 시각이 뒤여도 뺀 것으로 보지 않는다)
  hold(3, now - 5000, t.key); db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,'su:root',?,'ok','op-x')", now, t.key, fp); await assert.rejects(R.startVerify(id, { re: true }), tired); clear();
  // 짝 표가 없던 판이 만든 회차는 줄에 적힌 짝을 본다
  const pairs = db.all('SELECT * FROM twins'); assert.ok(pairs.length > 0, '전제'); no(3, Date.now()); db.run('DELETE FROM twins'); await assert.rejects(R.startVerify(id, { re: true }), tired); clear(); for (const p of pairs) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,?,?,?)', p.key, p.other, p.named, p.cur, p.at);
  // 재검증이 거부돼 ‘확인 필요’ — 다시 검증하는 단추도 같은 규칙이다
  const V = sv.acc.root; sv.acc.root = 'By-Hand-0009!'; await verify(id, { re: true }); assert.equal(st(id, t)[0], 'check'); sv.acc.root = V; clear(); db.run('DELETE FROM reverify_sent'); no(3, Date.now());
  assert.deepEqual([(await R.verifiable(await op(id))).ready, (await R.verifiable(await op(id))).waiting], [0, 1]); await assert.rejects(R.startVerify(id), tired); clear(); no(2, Date.now()); assert.equal((await R.verifiable(await op(id))).ready, 1); await verify(id); assert.equal(st(id, t)[0], 'changed');
});

test('③ 횟수는 점검과 같은 범위로 센다 — 같은 서버일 수 있는 기록(앞의 짝 · 포트만 다른 등록 · 같은 등록 번호의 다른 기록)에 쌓인 것도 든다 · 다만 그 기록에서 맞은 것으로 이 서버의 실패를 지우지는 않는다(지금도 같은 서버라고 말할 수 있는 기록만 지운다)', async () => {
  await reset({ perAccountTries: 2 }); const t = lin('g-near'); const u = mate(t); put(t, { acc: { root: C[0], ops: C[0] } }); const id = await ready('같을 수 있는 기록', [t], VIA); await wave(id); assert.equal(st(id, t)[0], 'changed', '전제');
  const rec = (key, reg, host, port) => Rec.putRecord(db, key, reg, { seat: hostSeat({ host, port }), corp: 'c-near', exec: 'local', name: 'g-near', port }, Date.now()); rec(u.key, u.key, '10.7.9.1', 22); rec('bm:near-dup', 'bm:near-dup', '10.7.9.1', 22); rec('bm:near-port', 'bm:near-port', '10.7.9.1', 2222); rec(`${u.key}~2`, u.key, '10.7.9.2', 22);
  for (const [a, b] of [[t.key, 'bm:near-was'], ['bm:near-was', t.key]]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,0,?)', a, b, Date.now());
  const sures = [u.key, 'bm:near-dup']; const maybe = ['bm:near-was', 'bm:near-port', `${u.key}~2`];   // near-dup = 같은 주소 · 포트를 두 번 등록한 줄(짝의 짝 — 지금도 같은 서버다)
  assert.deepEqual([...Rec.nearAmong(db, [t.key]).get(t.key)].sort(), [...sures.map((k) => [k, true]), ...maybe.map((k) => [k, false])].sort(), '전제'); assert.deepEqual(Rec.nearOf(db, t.key).sort(), [...sures, ...maybe].sort());
  const fp = 'v'.repeat(24); let k = 0; const log = (key, n, ago, result = 'reject') => { for (let i = 0; i < n; i += 1) { k += 1; db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?, ?, 'su:root', ?, ?, 'op-x')", Date.now() - ago, key, `${fp}${k}`, result); } };
  const hold = (key, n, ago) => { for (let i = 0; i < n; i += 1) db.run("INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?, 'b-x', 'op-x', ?, 'su:root', ?, 'unclear')", Date.now() - ago, key, fp); };
  const go = async (what, want, ...put1) => { db.run('DELETE FROM attempts'); db.run('DELETE FROM attempt_holds'); for (const [fn, ...a] of put1) fn(...a); const got = await verify(id, { re: true }).then(() => true, (e) => { tired(e); return false; }); assert.equal(got, want, what); };
  for (const x of [...sures, ...maybe]) {
    const sure = sures.includes(x); await go(`${x} 의 거부`, false, [log, x, 3, 0]); await go(`${x} 의 답 없음`, false, [hold, x, 3, 0]); await go(`${x} 와 나눠 쌓임`, false, [log, x, 1, 0], [log, t.key, 1, 0], [hold, x, 1, 0]); await go(`${x} 상한까지`, true, [log, x, 2, 0]);
    await go(`${x} 에서 맞은 뒤`, true, [log, x, 3, 5000], [log, x, 1, 0, 'ok']); await go(`이 서버에서 맞은 뒤 — ${x} 의 거부`, true, [log, x, 3, 5000], [log, t.key, 1, 0, 'ok']); await go(`이 서버에서 맞은 뒤 — ${x} 의 답 없음`, true, [hold, x, 3, 5000], [log, t.key, 1, 0, 'ok']);
    await go(`${x} 에서 맞은 것이 이 서버의 거부를`, sure, [log, t.key, 3, 5000], [log, x, 1, 0, 'ok']); await go(`${x} 에서 맞은 것이 이 서버의 답 없음을`, sure, [hold, t.key, 3, 5000], [log, x, 1, 0, 'ok']);
  }
});

test('③ vCenter 를 다시 세우거나 법인의 엣지를 바꿔 기록이 새로 생긴 서버도, 앞 기록에 쌓인 실패를 이어 센다 — 그 앞 기록의 다른 통로에 쌓인 것까지 · 값은 나누지 않고, 법인이나 이름이 다르거나 모르는 서버는 세지 않는다', async () => {
  await reset({ perAccountTries: 2 }); for (const x of ['recs', 'twins']) db.run(`DELETE FROM ${x}`);
  const vmSeat = (vcUuid, vm) => ({ host: '', vcUuid, vcAddr: `${vcUuid}:443`, vmUuid: vm, spot: vm && `v\n${vm}` }); const bm = (host) => hostSeat({ host, port: 22 });
  const rec = (key, seat, o = {}) => Rec.putRecord(db, key, key, { seat, corp: 'k1', exec: 'edge:e1', name: 'db01', port: 22, ...o }, Date.now()); const near = (k) => Object.fromEntries([...Rec.nearAmong(db, [k]).get(k)].sort());
  rec('vm:k:1', vmSeat('u1', 'i-1')); rec('vm:k:9', vmSeat('u2', 'i-1'), { corp: 'k2', exec: 'local', name: 'db01-new' }); rec('vm:k:8', vmSeat('u2', 'i-8')); rec('vm:k:7', vmSeat('u1', '')); rec('vm:k:6', vmSeat('u2', ''));   // 9 = 같은 VM 을 다른 vCenter 에서 · 7 · 6 = 고유 번호를 모르는 VM
  assert.deepEqual([near('vm:k:1'), near('vm:k:9'), near('vm:k:8'), near('vm:k:7')], [{ 'vm:k:9': false }, { 'vm:k:1': false }, {}, {}]); assert.deepEqual([Rec.peersOf(db, 'vm:k:1'), Rec.relatedOf(db, 'vm:k:9')], [[], []], '값을 나누는 짝은 아니다');
  rec('bm:k1', bm('10.7.9.5')); rec('bm:k2', bm('10.7.9.5'), { exec: 'edge:e2' }); rec('bm:k3', bm('10.7.9.5'), { exec: 'edge:e2', corp: 'k2' }); rec('bm:k4', bm('10.7.9.5'), { exec: 'edge:e2', name: 'db02' }); rec('bm:k5', bm('10.7.9.6'), { exec: 'edge:e2' }); rec('bm:k6', bm('10.7.9.5'), { exec: 'edge:e3', corp: '' }); rec('bm:k7', bm('10.7.9.5'), { exec: 'edge:e4', corp: '' });
  assert.deepEqual([near('bm:k1'), near('bm:k2'), near('bm:k4'), near('bm:k5'), near('bm:k6')], [{ 'bm:k2': false }, { 'bm:k1': false }, {}, {}, {}], 'k3 = 같은 엣지지만 법인이 다르다 · k6 · k7 = 법인을 모르고 엣지가 다르다');
  // 앞 VM 기록의 다른 통로 — 짝 표는 앞 번호에 붙어 있다
  for (const [x, y] of [['vm:k:1', 'x:k1'], ['x:k1', 'vm:k:1']]) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,1,1,?)', x, y, Date.now());
  assert.deepEqual([near('vm:k:9'), near('x:k1')], [{ 'vm:k:1': false, 'x:k1': false }, { 'vm:k:1': true, 'vm:k:9': false }]);
  // 실제 길 — 틀린 후보 둘을 넣고 멈춘 서버를 새 번호로 다시 점검한다: 아무것도 보내지 않는다
  const a = lin('kin-vm', { reg: 'vm:vc1:kin-vm', seat: vmSeat('u1', 'i-kin') }); const sv = put(a, { acc: { root: C[4] } }); const o1 = await mk('앞 번호', [a], ROOT); await precheck(o1.id); assert.deepEqual([sv.log, pre(o1.id, a)], [['guest:root/1', 'guest:root/2'], ['mismatch', 'budget']], '전제'); await R.closeOp(o1.id, {});
  const n = { ...a, key: 'vm:vc1:kin-again', reg: 'vm:vc1:kin-again', moref: 'kin-again', seat: vmSeat('u2', 'i-kin') }; const o2 = await mk('새 번호', [n], ROOT); await precheck(o2.id); assert.deepEqual([sv.log.length, pre(o2.id, n)], [2, ['mismatch', 'budget']]);
  age(61 * 60_000); await precheck(o2.id); assert.equal(sv.log.length > 2, true, '시도 창이 지나면 이어 간다'); await R.closeOp(o2.id, {});
});

test('③ 보내지 않을 계정에 쌓인 실패로는 막지 않는다 — 다른 통로에서 바뀐 것을 아는 계정 · 거쳐 들어가지 않는 통로(Windows 게스트)의 로그인 계정 · 첫 검증에서 이 회차가 이미 확인한 계정 · 서버가 많아도 한 대씩 센다', async () => {
  let k = 0; const no = (t, account) => { for (let i = 0; i < 3; i += 1) { k += 1; db.run("INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?, ?, ?, ?, 'reject', 'op-x')", Date.now(), t.key, account, `${'z'.repeat(24)}${k}`); } };
  await reset({ perAccountTries: 2 }); const a = lin('n-moved'); const sa = put(a, { acc: { root: C[0], ops: C[0], svc: C[0] } }); const one = await ready('다른 통로에서 바뀜', [a], { accounts: { linuxLogin: ['ops'], loginSelf: false, extra: ['svc'] } }); await wave(one); assert.equal(st(one, a)[0], 'changed', '전제');
  no(a, 'su:root'); await assert.rejects(R.startVerify(one, { re: true }), tired); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, 'root', ?, ?, 'elsewhere')", a.key, Date.now(), one); const n = sa.log.length; await verify(one, { re: true }); assert.deepEqual(sa.log.slice(n), ['guest:ops/1', 'guest:su svc/?']);
  const w = win('n-win'); put(w, { acc: { Administrator: C[0], svc: C[0] } }); const two = await ready('Windows', [w], { accounts: { winLogin: ['Administrator'], loginSelf: false, root: false, extra: ['svc'] } }); await wave(two); assert.equal(st(two, w)[0], 'changed', '전제'); no(w, 'administrator'); assert.equal((await verify(two, { re: true })).started, 1); assert.match(row(two, w).detail, /재검증 통과/); no(w, 'SVC'); await assert.rejects(R.startVerify(two, { re: true }), tired);
  const f = lin('n-first'); const sf = put(f, { acc: { root: C[0], ops: C[0] }, change: (p) => { if (p.account !== 'ops') return 'ok'; sf.down = true; return 'lost'; } }); const three = await ready('첫 검증', [f], { accounts: { linuxLogin: ['ops'], loginSelf: true } }); await wave(three); assert.deepEqual([['sent', 'verify-pending'].includes(st(three, f)[0]), !!B.led(f, 'root').verified_at], [true, true], '전제 — root 는 확인됐고 ops 의 답만 받지 못했다'); sf.down = false; no(f, 'su:root'); db.run('DELETE FROM attempt_holds'); await verify(three); assert.equal(st(three, f)[0], 'changed');
  await reset({ perAccountTries: 2 }); const many = Array.from({ length: 205 }, (_, i) => lin(`n-${i}`)); for (const t of many) put(t, { acc: { root: C[0] } }); const all = await ready('많은 서버', many, ROOT); await wave(all); await wave(all); assert.equal(db.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state = 'changed'", all).n, 205, '전제'); no(many[0], 'root'); no(many[204], 'root'); const r = await verify(all, { re: true }); assert.deepEqual([r.started, r.waiting], [203, 2]);
});

test('③ 엣지의 회신을 한 번 잃은 재검증은 곧바로 다시 할 수 있다 — 두 번 잃으면 시도 창을 기다린다 · 검증 묶음이 미리 적은 sudo 의 몫은 root 의 실패로 치지 않는다 · 점검 묶음의 것은 친다', async () => {
  const AG = 'e-g'; const drive = async (r, o = {}) => { await edgeTurn(AG, o.lose ? async () => undefined : null, o); await r.done; };
  await reset({ perAccountTries: 2 }); const t = lin('g-edge', { exec: `edge:${AG}` }); const sv = put(t, { acc: { root: C[0], ops: C[0] } }); const { id } = await mk('회신을 잃음', [t], VIA); await drive(await R.startPrecheck(id)); await plan(id); await drive(await R.startWave(id, { by: 'alice', ackAttention: true })); await drive(await R.startVerify(id).catch(() => ({ done: null }))).catch(() => {}); assert.equal(st(id, t)[0], 'changed', '전제'); db.run('DELETE FROM attempt_holds'); void sv;
  const again = () => R.startVerify(id, { re: true }); await drive(await again(), { lose: true }); assert.match(row(id, t).detail, /법인 엣지가 결과를 알리지 않았습니다/); assert.equal(wrote(t.key).filter((x) => x === 'su:root:sudo').length, 4, '전제 — 가장 많은 수로 적어 둔 것이 남았다');
  await drive(await again(), { lose: true }); await assert.rejects(again(), tired); age(HOUR); await drive(await again()); assert.match(row(id, t).detail, /재검증 통과/); assert.deepEqual(wrote(t.key).filter((x) => /:(verify|sudo)$/.test(x)), [], '통하면 지운다');
  await R.closeOp(id); const o = (await mk('점검의 회신을 잃음', [t], VIA)).id; await drive(await R.startPrecheck(o), { lose: true }); assert.ok(wrote(t.key).includes('su:root:sudo'), '전제'); await assert.rejects(again(), tired, '점검은 root 의 실패가 될 수 있는 sudo 에도 묻는다');
});

/* ═══ ④ 틀린 값에 답 없이 끊는 서버 ═══ */

test('④ 틀린 값에 답하지 않고 끊는 서버도 다음 후보에 닿는다 — 한 번은 회선 탓일 수 있어 같은 값을 다시 넣고, 두 묶음이 그렇게 끝난 뒤부터 오래된 것부터 돌린다 · 맞았던 값도 두 번 답이 없으면 다른 후보 뒤다 · 회신 하나가 통째로 사라진 것은 한 번이다', async () => {
  const base = B.chan('guest'); const cut = { ...base, async open(t, a, pw) { const sv = B.servers.get(t.ip) || B.servers.get(t.host); if (sv?.cut && sv.acc[a] !== pw) { const i = C.indexOf(pw); sv.log.push(`guest:${a}/${i < 0 ? '?' : i + 1}`); return { login: 'unreachable', sent: true }; } return base.open(t, a, pw); } };
  const box = async (o = {}) => { await reset(o); X._setChannelsForTest(() => ({ guest: cut, ssh: B.chan('ssh'), winrm: B.chan('winrm'), idrac: B.chan('idrac') })); }; const asked = async (id, sv) => { sv.log.length = 0; await precheck(id); return sv.log.map((x) => x.split('/')[1]); };
  await box(); const t = lin('f-cut'); const sv = put(t, { acc: { root: C[2] }, cut: true, log: [] }); const { id } = await mk('끊는 서버', [t], { candidates: C.slice(0, 3), ...ROOT }); const seen = [];
  for (let i = 0; i < 4; i += 1) { seen.push(await asked(id, sv)); assert.equal(pre(id, t)[0], i < 3 ? 'unreachable' : 'pending', `${i + 1}번째 창`); age(HOUR); } assert.deepEqual(seen, [['1'], ['1'], ['2'], ['3']]); assert.deepEqual(wrote(t.key), ['root:ok'], '맞는 값을 찾으면 답 없던 기록을 지운다');
  // 맞았던 값(원장의 지금 값) — 사람이 서버의 비밀번호를 후보 하나로 바꿨다
  await box(); const w = lin('f-was'); const sw = put(w, { acc: { root: C[0] }, log: [] }); const one = await ready('앞 회차', [w], ROOT); await wave(one); await R.closeOp(one); age(HOUR); sw.acc.root = C[1]; sw.cut = true; const two = (await mk('맞았던 값', [w], { candidates: C.slice(1, 3), ...ROOT })).id; const turns = [];
  for (let i = 0; i < 3; i += 1) { turns.push(await asked(two, sw)); age(HOUR); } assert.deepEqual([turns, pre(two, w)[0]], [[['?'], ['?'], ['2']], 'pending']);
  // 엣지의 회신이 사라졌다 — 보내지 않았을 수도 있는 후보까지 함께 남지만 한 번이다: 넣은 적 없는 후보를 앞세우지 않는다
  await box({ perAccountTries: 2 }); const e = lin('f-edge', { exec: 'edge:e1' }); put(e, { acc: { root: C[0] }, log: [] }); const three = (await mk('사라진 회신', [e], { candidates: C.slice(0, 3), ...ROOT })).id; const turn = async (o) => { const r = await R.startPrecheck(three); const j = await edgeTurn('e1', o.lose ? async () => undefined : null, o); await r.done; return j.targets[0].tries.map((x) => C.indexOf(x.value) + 1); };
  assert.deepEqual(await turn({ lose: true }), [1, 2]); assert.deepEqual(wrote(e.key), ['root:login', 'root:login'], '전제'); age(HOUR); assert.deepEqual(await turn({ lose: true }), [1, 2], '한 번으로는 차례를 바꾸지 않는다'); age(HOUR); assert.deepEqual(await turn({}), [3, 1], '두 번이면 넣어 본 적 없는 후보부터'); assert.equal(pre(three, e)[0], 'pending');
});

test('④ 값의 일이 아닌 답은 차례를 바꾸지 않는다 — 맞다고 밝힌 뒤 다른 확인을 요구하는 서버(두 단계 인증)와 잠긴 계정은 몇 번을 점검해도 같은 값부터 넣고, 틀린 후보를 넣지 않는다 · 횟수로는 센다 · 옛 엣지의 결과도 같다', async () => {
  const { tallyOf } = await import('../src/pwrotate/holds.js'); const assertSame = assert.deepEqual;
  for (const [answer, kind, why] of [[{ login: 'more-auth', code: 'more-auth', sent: true, accepted: true }, 'more', 'more-auth'], [{ login: 'lockout', sent: true }, 'told', 'lockout']]) {
    await reset(); const got = []; X._setChannelsForTest(() => ({ guest: { tellsSecret: true, async open(t, a, pw, o) { o.onSecret?.(); got.push(C.indexOf(pw) + 1); return pw === C[0] ? { ...answer } : { login: 'reject', sent: true }; }, async validate() { return 'error'; } } }));
    const t = lin(`w-${kind}`); const { id } = await mk(`값의 일이 아님 ${kind}`, [t], { candidates: C.slice(0, 3), ...ROOT }); for (let i = 0; i < 4; i += 1) { await precheck(id); assertSame(pre(id, t), ['unreachable', why]); age(HOUR); }
    assertSame(got, [1, 1, 1, 1], kind); assertSame([...new Set(wrote(t.key))], [`root:${kind}`]);
    const s = await L.attemptState(t.key, { windowMs: 10 * HOUR }); assertSame([s.holdsByAccount.get('root'), s.holdsTotal, s.lostIn.size, s.unclearRuns.size], [4, 4, 0, 0], '횟수로는 센다');
  }
  const input = { family: 'linux', tries: [{ account: 'root', fp: 'a' }], rootTries: [] }; const old = (login) => tallyOf('precheck', input, { survey: { login }, attempts: [] }).keep.map((x) => x.kind); assertSame([old('more-auth'), old('lockout'), old('timeout'), old('error')], [['told'], ['told'], ['login'], ['unclear']], '옛 엣지');
});

test('④ 후보의 차례(순수) — 답 없던 묶음의 수는 계정마다 센다(같은 묶음의 여러 줄은 하나) · 하나면 차례가 그대로고, 둘이면 마지막으로 넣어 본 때가 오래된 것부터 · 새 값의 확인에서 답이 없던 것은 후보의 차례와 상관없다', async () => {
  await reset(); const key = 'vm:vc1:pure'; const add = (batch, account, fp, ts, kind = 'login') => db.run('INSERT INTO attempt_holds (ts, batch, op_id, key, account, fp, kind) VALUES (?,?,?,?,?,?,?)', ts, batch, 'op', key, account, fp, kind);
  const values = ['a', 'b', 'c'].map((fp) => ({ account: null, fp, value: fp })); const from = Date.now() - 10 * HOUR; const order = async (account = 'root') => { const s = await L.attemptState(key, { windowMs: 1000 }); return O.pickTries({ accounts: [account], values, st: s, limit: { perAccount: 3, perTarget: 9 } }).tries.map((x) => x.fp).join(''); };
  add('b1', 'root', 'a', from); add('b1', 'root', 'b', from); assert.equal(await order(), 'abc', '한 묶음'); add('b2', 'root', 'a', from + 5, 'verify'); assert.equal(await order(), 'abc', '새 값의 확인'); add('b3', 'ops', 'a', from + 6); assert.equal(await order(), 'abc', '다른 계정'); assert.equal(await order('ops'), 'abc');
  add('b4', 'root', 'a', from + 9); assert.equal(await order(), 'cba', '두 묶음 — 넣은 적 없는 것 · 오래된 것 차례'); db.run('INSERT INTO attempts (ts, key, account, fp, result) VALUES (?,?,?,?,?)', from - 9, key, 'root', 'a', 'ok'); assert.equal(await order(), 'cba', '맞았던 값도 그 뒤 두 번 답이 없으면'); db.run("DELETE FROM attempt_holds WHERE batch = 'b1'"); assert.equal(await order(), 'abc', '한 번이면 맞았던 값이 먼저다');
});

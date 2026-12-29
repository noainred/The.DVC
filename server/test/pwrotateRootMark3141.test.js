import './_isolateConfig.js';
/**
 * pwrotateRootMark3141.test.js — v3.141 6차 반증: 로그인의 답을 원장의 표지로 옮기는 두 규칙.
 *  · 6B-1 — **SSH 로 넣은** root 의 직접 로그인 거부는 root 로 들어가 본 적이 있는 서버에서만 ‘그 값이 틀렸다’ 는 말이다. 원격 로그인을 막아 둔 sshd 는 맞는 값에도 같은 답을 한다 — 믿던 판은 맞는 값에 ‘거부됨’ 을 달아 같은 작전이 root 를 다시 바꿨다.
 *    VM 은 게스트 작업이라 sshd 를 지나지 않는다 — 거부를 그대로 믿는다(F-1: 통로를 가리지 않던 판은 사람이 바꾼 root 를 ‘난수 적용됨’ 이라 하고 같은 작전이 건너뛰었다).
 *  · K-3 — 그 대신 sudo 로 올라가는 서버에서는 점검이 원장의 root 값을 **해시로** 대조한다(로그인 시도 없음). 직접 로그인의 거부를 믿지 않기만 하던 판은 사람이 바꾼 root 를 알아채지 못해 같은 작전이 root 를 건너뛴 채 ‘변경됨’ 으로 끝났다.
 *  · 6B-5 — 다른 등록 줄의 회차가 **실제로 들어간 값**이 이 줄이 들고 있는 값과 다르면 이 줄의 값은 옛 값이다. 적지 않던 판은 사람이 서버에서 바꾼 로그인 계정을 두 줄 모두 ‘난수 적용됨’ 이라 했다.
 *    이름까지 같은 줄에만 단다(F-3: 주소만 같은 **다른 서버**의 회차가 지나가면 맞는 값이 옛 값이 되어 점검이 막히고 재검증을 건너뛰었다).
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('rootmark', { source: 'live' }); const { C, L, db } = B;
const P = await import('../src/pwrotate/policyView.js'); const { sealAlways } = await import('../src/pwrotate/vault.js');
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset({ perAccountTries: 3, perTargetTries: 5 }));   // 시도 상한이 답을 가리지 않게

let n = 0; const HUMAN = 'Human-Set-0001!'; const tick = () => new Promise((r) => { setTimeout(r, 5); });
const ROOT_ONLY = { accounts: { linuxLogin: ['app'], root: true, loginSelf: false } }; const BOTH = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } };
const close = (id) => B.R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
/** 한 서버의 두 줄(VM · 등록된 물리 서버). name · port = 등록 줄의 이름과 SSH 포트(주지 않으면 VM 과 같은 이름 · 22). */
const two = (o = {}, win = false, { name = '', port = 22 } = {}) => {
  n += 1; const ip = `10.94.7.${n}`; const seat = (x) => ({ host: ip, vcUuid: '', vcAddr: '', vmUuid: '', ...x }); const sv = { acc: { app: C[0], root: C[1] }, sudo: 'ok', log: [], ...o };
  const vm = (win ? B.win : B.lin)(`rm${n}`, { ip }); Object.assign(vm, { reg: vm.key, seat: seat({ vcUuid: 'U-vc1', vcAddr: 'vc1.test', vmUuid: `I-${n}`, spot: `v\nrm-${n}` }) }); B.put(vm, sv);
  const bm = { ...vm, ...(name ? { name, hostName: name } : {}), key: `bm:rm${n}`, reg: `bm:rm${n}`, kind: win ? 'bm-windows' : 'bm-linux', channel: win ? 'winrm' : 'ssh', port: win ? 0 : port, seat: seat({ spot: `p\n${ip}\n${win ? 0 : port}` }) }; delete bm.moref;
  const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); vm.twin = twin(bm); bm.twin = twin(vm); return { vm, bm, sv };
};
/** 회차 한 번(점검 · 새 값 · 단계 · 닫기) — 서버의 지금 비밀번호를 아는 사람이 후보를 넣는다. */
const run = async (name, t, sv, cfg = BOTH, { state = 'changed', cands = null } = {}) => {
  const o = await B.mk(name, [t], { candidates: cands || [...new Set([...Object.values(sv.acc), C[4]])].slice(0, 5), ...cfg }); await B.precheck(o.id); const p = await B.plan(o.id); assert.equal(p.ok, true, JSON.stringify(p)); await B.wave(o.id);
  assert.equal(B.st(o.id, t.key)[0], state, `${name}: ${JSON.stringify(B.st(o.id, t.key))}`); await close(o.id); await tick(); B.age(B.HOUR); return o.id;   // 다음 회차까지 시도 창이 지났다
};
const why = (r, a) => db.get("SELECT COALESCE(why, '') AS why FROM ledger_stale WHERE key = ? AND account = ?", r.key, a)?.why;
const events = (r, a, e) => db.all('SELECT op_id, value FROM ledger_hist WHERE key = ? AND account = ? AND event = ?', r.key, a, e).map((x) => ({ ...x }));
/** 줄마다 [서버의 상태, 그 계정의 상태, 까닭, 세지 않는가]. */
const says = async (rows, a) => { const v = await P.policyRows('os', { _loaded: { rows, vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } }); return v.rows.map((r) => { const x = r.accounts.find((y) => y.account.toLowerCase() === a.toLowerCase()) || {}; return [r.status, x.status, x.why || '', !!x.gone]; }); };
const OK = ['ok', 'ok', '', false]; const MOVED = ['unknown', 'unknown', 'later-line', false];

/* ── 6B-1 — root 의 직접 로그인 거부 ──────────────────────────────────────── */

/** 등록된 물리 서버(SSH) 한 대 — root 의 원격 로그인을 막아 둔 것이 기본이다. guest = 게스트 작업으로 들어가는 VM(sshd 를 지나지 않아 막을 것이 없다). */
const one = (o = {}, { guest = false } = {}) => {
  n += 1; const t = B.lin(`rm${n}`, { ip: `10.94.7.${n}` }); if (!guest) { Object.assign(t, { key: `bm:rm${n}`, kind: 'bm-linux', channel: 'ssh', port: 22 }); delete t.moref; }
  const sv = { acc: { app: C[0], root: C[1] }, sudo: 'ok', noDirect: guest ? [] : ['root'], log: [], ...o }; B.put(t, sv); return { t, sv };
};
const AS = (...linuxLogin) => ({ accounts: { linuxLogin, root: true, loginSelf: false } });
/** 새 작전의 점검만 한다(바꾸지 않는다) — cands = 사람이 넣은 후보. */
const look = async (name, t, cands, cfg = AS('root', 'app'), turn = null) => { const o = await B.mk(name, [t], { ...cfg, candidates: cands }); const r = await B.R.startPrecheck(o.id); if (turn) await B.edgeTurn('e1', turn === true ? null : turn); await r.done; const pre = B.pre(o.id, t.key); await close(o.id); await tick(); B.age(B.HOUR); return pre; };
const rootTries = (sv) => sv.log.splice(0).filter((x) => x.includes(':root/')); const ROOT_FIRST = { cands: [C[1], C[0]] };   // 후보는 계정마다 한 값씩 돌아가며 넣는다 — root 의 값이 먼저면 root 로 들어간다(막힌 서버는 app 으로)

test('㉮ 직접 로그인이 막힌 서버 — root 의 맞는 값이 직접 로그인에서 거부돼도 표지를 달지 않는다(sudo · su, 로그인 계정의 차례가 어떻든) · 같은 작전이 root 를 다시 바꾸지 않는다', async () => {
  for (const way of [{ sudo: 'ok' }, { sudo: 'not-allowed' }]) for (const names of [['root', 'app'], ['app', 'root']]) {
    const what = `${way.sudo === 'ok' ? 'sudo' : 'su'} · ${names}`; const { t, sv } = one(way); await run(`작전 ${n}`, t, sv, { ...AS(...names), campaign: `작전 ${n}` }, ROOT_FIRST); assert.equal(B.led(t.key, 'app').how, 'login', '전제 — app 으로 들어갔다'); const root = sv.acc.root; assert.notEqual(root, C[1], '전제 — root 를 바꿨다'); sv.acc.app = HUMAN; sv.log = [];
    const o = await B.mk('같은 작전 — app 도', [t], { accounts: { linuxLogin: names, root: true, loginSelf: true }, campaign: `작전 ${n}`, candidates: [C[3], HUMAN] }); await B.precheck(o.id);   // app 의 첫 후보가 틀려 root 의 직접 로그인까지 간다
    assert.deepEqual(rootTries(sv).length > 0, true, `전제 — root 를 직접 넣어 거부됐다(${what})`);
    assert.deepEqual([why(t, 'root'), (await says([t], 'root'))[0].slice(0, 2)], [undefined, ['ok', 'ok']], what); assert.equal((await B.plan(o.id)).ok, true); await B.wave(o.id); assert.deepEqual(B.st(o.id, t.key), ['changed', '']); assert.equal(sv.acc.root === root, true, `root 는 이 작전에서 이미 끝났다 — ${what}`); assert.notEqual(sv.acc.app, HUMAN); await close(o.id);
  }
});

test('㉯ 직접 로그인되던 서버의 root 가 정말 바뀌었으면 단다 — 시도 기록이 정리된 뒤에도 · 마지막 점검이 다른 계정으로 들어갔어도 · 이번에 처음 root 로 들어갔어도', async () => {
  const { t, sv } = one({ noDirect: [] }); await run('root 로 들어가 바꿈', t, sv, AS('root', 'app'), ROOT_FIRST); assert.equal(B.led(t.key, 'app'), undefined, '전제 — root 로 들어갔다'); assert.deepEqual(await look('app 으로 들어감', t, [C[0]], AS('app')), ['pending', '']);
  db.run('DELETE FROM attempts'); sv.acc = { app: 'Human-Set-0002!', root: HUMAN }; assert.deepEqual(await look('새 작전', t, [C[0], 'Human-Set-0002!']), ['pending', '']); assert.deepEqual([why(t, 'root'), (await says([t], 'root'))[0][0]], ['', 'rejected']);
  const x = one({ noDirect: [] }); await run('app 으로 들어가 root 를 바꿈', x.t, x.sv, AS('app', 'root')); x.sv.acc = { app: 'Human-Set-0002!', root: HUMAN }; assert.deepEqual(await look('새 작전', x.t, [HUMAN]), ['pending', '']); assert.equal(why(x.t, 'root'), '', '이 묶음에서 root 로 직접 들어갔다 — 막힌 서버가 아니다');
});

test('su 의 거부는 그대로 믿는다 — root 로그인이 막힌 서버에서도 · 같은 묶음에서 su 로 통한 값은 직접 로그인이 거부돼도 맞는 값이다(뒤에 root 로그인을 막은 서버)', async () => {
  const { t, sv } = one({ sudo: 'not-allowed' }); await run('첫 회차', t, sv, AS('app', 'root'), ROOT_FIRST); sv.acc.root = HUMAN; assert.deepEqual(await look('새 작전', t, [C[0], HUMAN], AS('app')), ['pending', '']); assert.equal(why(t, 'root'), '');
  const h = one({ sudo: 'not-allowed', noDirect: [] }); await run('root 로 들어가 바꿈', h.t, h.sv, AS('root', 'app'), ROOT_FIRST); h.sv.noDirect = ['root']; assert.deepEqual(await look('root 로그인을 막은 뒤', h.t, [C[0]]), ['pending', '']);
  assert.equal(h.sv.log.some((x) => x.includes('su root/')), true, '전제 — su 로 넣어 통했다'); assert.deepEqual([why(h.t, 'root'), (await says([h.t], 'root'))[0][0]], [undefined, 'ok']);
});

test('해시 대조로 확인한 root 는 ‘직접 들어갔다’ 가 아니다 — 재검증이 통과한 뒤의 점검에서도 막힌 직접 로그인의 거부를 믿지 않는다', async () => {
  const { t, sv } = one({ hash: true }); const id = await run('첫 회차', t, sv, AS('app', 'root')); sv.acc.app = HUMAN; assert.deepEqual(await look('둘째 작전', t, [C[3], HUMAN]), ['pending', '']); sv.acc.app = C[0];
  await B.verify(id, { re: true }); assert.equal(db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND account = 'root' AND result = 'ok'", t.key).n, 1, '전제 — 재검증이 앞의 거부를 풀며 맞음을 적었다'); B.age(B.HOUR);
  sv.acc.app = HUMAN; sv.log = []; assert.deepEqual(await look('셋째 작전', t, [C[2], HUMAN]), ['pending', '']); assert.equal(rootTries(sv).length > 0, true, '전제 — root 를 직접 넣어 거부됐다'); assert.deepEqual([why(t, 'root'), (await says([t], 'root'))[0][0]], [undefined, 'ok']);
});

test('엣지 · 옛 엣지가 돌려준 결과도 같은 답이다', async () => {
  for (const [what, make] of [['엣지', true], ['옛 엣지', async (job, targets) => ({ ok: true, results: (await B.X.runBatch({ mode: job.kind, targets }, { concurrency: 1 })).map(({ attemptsAll: _a, ...r }) => r) })]]) {
    for (const [noDirect, want] of [[['root'], undefined], [[], '']]) {
      const { t, sv } = one({ noDirect }); await run('첫 회차', t, sv, AS('root', 'app'), ROOT_FIRST); sv.acc.app = HUMAN; if (!noDirect.length) sv.acc.root = 'Human-Set-0002!'; const e = { ...t, exec: 'edge:e1' };
      sv.log = []; assert.deepEqual(await look('엣지의 점검', e, [C[3], HUMAN], AS('root', 'app'), make), ['pending', ''], what); assert.equal(rootTries(sv).length > 0, true, `전제 — root 를 직접 넣어 거부됐다(${what})`); assert.equal(why(t, 'root'), want, `${what} · ${noDirect.length ? '막힌 서버 — 맞는 값' : '들어가던 서버 — 바뀐 값'}`);
    }
  }
});

test('게스트 작업으로 들어가는 VM 은 sshd 를 지나지 않는다 — root 로 들어가 본 적이 없어도 거부를 그대로 믿는다: 사람이 바꾼 root 는 ‘거부됨’ 이고 같은 작전이 다시 바꾼다(엣지 · 옛 엣지도 같다)', async () => {
  for (const names of [['app', 'root'], ['root', 'app']]) {
    const { t, sv } = one({}, { guest: true }); const campaign = `작전 ${n}`; await run(campaign, t, sv, { ...AS('app', 'root'), campaign }); assert.equal(L.loggedInAs(db, t.key).includes('root'), false, '전제 — root 로 들어간 적이 없다'); sv.acc = { app: 'Human-Set-0002!', root: HUMAN }; sv.log = [];
    const o = await B.mk('같은 작전 — app 도', [t], { accounts: { linuxLogin: names, root: true, loginSelf: true }, campaign, candidates: [C[3], 'Human-Set-0002!'] }); await B.precheck(o.id); assert.deepEqual(rootTries(sv)[0], 'guest:root/?', '전제 — 포탈이 아는 root 를 직접 넣어 거부됐다');
    assert.deepEqual([why(t, 'root'), (await says([t], 'root'))[0].slice(0, 2)], ['', ['rejected', 'rejected']], names.join()); assert.equal((await B.plan(o.id)).ok, true); await B.wave(o.id); assert.deepEqual(B.st(o.id, t.key), ['changed', '']); assert.equal(sv.acc.root === HUMAN, false, '사람이 넣은 root 를 남겨 두고 끝나지 않는다'); await close(o.id);
  }
  for (const [what, make] of [['엣지', true], ['옛 엣지', async (job, targets) => ({ ok: true, results: (await B.X.runBatch({ mode: job.kind, targets }, { concurrency: 1 })).map(({ attemptsAll: _a, ...r }) => r) })]]) {
    const { t, sv } = one({}, { guest: true }); await run('첫 회차', t, sv, AS('app', 'root')); sv.acc = { app: 'Human-Set-0002!', root: HUMAN }; assert.deepEqual(await look('엣지의 점검', { ...t, exec: 'edge:e1' }, [C[3], 'Human-Set-0002!'], AS('app', 'root'), make), ['pending', ''], what); assert.equal(why(t, 'root'), '', what);
  }
});

test('입력마다의 답 — SSH 로 넣은 root 의 직접 로그인만 가린다: 게스트 작업(VM) · 다른 계정 · Windows · 장비 · 종류를 모르는 줄은 예전대로', async () => {
  const at = async (kind, account, tried, { login = null, result = 'reject', also = [] } = {}) => {
    const { t } = one(); const key = kind === 'idrac' ? `idrac:rm${n}` : t.key; db.run("INSERT INTO ledger (key, account, kind, cur, phase, verified_at, updated_at) VALUES (?,?,?,?,'verified',1,1)", key, account, kind, sealAlways(HUMAN)); const fp = await L.fingerprint(HUMAN);
    if (login) db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, state, login_account) VALUES ('x', ?, 1, 'vc1', 'local', ?, 'ssh', 'changed', ?)", key, kind, login);
    await L.recordAttempts('x2', [{ key, account: tried, fp, result }, ...also.map((x) => ({ key, fp, ...x }))]); return why({ key }, account);
  };
  assert.deepEqual([await at('bm-linux', 'root', 'root'), await at('bm-linux', 'root', 'root', { login: 'app' })], [undefined, undefined], '들어간 적이 없다'); assert.equal(await at('bm-linux', 'root', 'root', { login: 'root' }), '', '들어간 적이 있다'); assert.equal(await at('vm-linux', 'root', 'root'), '', 'VM 은 게스트 작업이다 — sshd 의 설정을 받지 않는다');
  assert.equal(await at('bm-linux', 'root', 'su:root'), '', 'su'); assert.equal(await at('bm-linux', 'root', 'root', { also: [{ account: 'su:root', result: 'reject' }] }), '', '직접 로그인과 su 가 함께 거부됐다 — su 의 거부다');
  assert.equal(await at('bm-linux', 'root', 'root', { login: 'root', also: [{ account: 'su:root', result: 'ok' }] }), undefined, 'su 로 통했다'); assert.equal(await at('bm-linux', 'root', 'root', { login: 'root', also: [{ account: 'app', result: 'ok' }] }), '', '다른 계정이 통한 것은 이 계정의 값에 대한 말이 아니다');
  assert.equal(await at('bm-linux', 'root', 'root', { also: [{ key: 'bm:other', account: 'root', fp: 'other', result: 'ok' }] }), undefined, '함께 적은 다른 서버의 로그인은 이 서버의 근거가 아니다'); assert.equal(await at('bm-linux', 'root', 'root', { login: 'root', also: [{ key: 'bm:other', account: 'su:root', result: 'ok' }] }), '', '다른 서버에서 통한 것도 이 서버의 답이 아니다');
  assert.equal(await at('bm-linux', 'app', 'app'), '', 'root 가 아닌 계정'); assert.deepEqual([await at('vm-windows', 'root', 'root'), await at('idrac', 'root', 'root'), await at(null, 'root', 'root')], ['', '', ''], 'Windows · 장비 · 종류를 모르는 옛 줄');
});

/* ── K-3 — 점검이 root 의 원장 값을 해시로 대조한다 ─────────────────────────── */

test('sudo 로 올라가는 서버 — 사람이 바꾼 root 를 점검이 알아본다(로그인 시도 없이 해시로): ‘거부됨’ 이 되고 같은 작전이 다시 바꾼다 — 직접 로그인이 막힌 물리 서버 · 로그인 계정에 root 를 적지 않은 회차 · VM · 비밀번호를 묻지 않는 sudo', async () => {
  for (const guest of [false, true]) for (const names of [['root', 'app'], ['app', 'root'], ['app']]) for (const probe of [undefined, { escalation: 'sudo-nopasswd', sudoLog: false }]) {
    const what = `${guest ? 'VM' : '물리 서버'} · ${names} · ${probe ? '묻지 않는 sudo' : 'sudo'}`; const { t, sv } = one({ hash: true, probe }, { guest }); const campaign = `작전 ${n}`; await run(campaign, t, sv, { ...AS('app'), campaign }); assert.equal(why(t, 'root'), undefined);
    sv.acc = { app: HUMAN, root: 'Human-Set-0002!' }; sv.log = []; const tries = db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND account IN ('root', 'su:root')", t.key).n;
    const o = await B.mk('같은 작전 — app 도', [t], { accounts: { linuxLogin: names, root: true, loginSelf: true }, campaign, candidates: [HUMAN, C[3]] }); await B.precheck(o.id); const log = sv.log.splice(0);
    assert.deepEqual([B.pre(o.id, t.key), log.filter((x) => x.includes(':hash')).length, log.at(-1).endsWith(':hash root'), log.some((x) => x.includes('su root/'))], [['pending', ''], 1, true, false], what); assert.equal(B.row(o.id, t.key).login_account, 'app', '전제 — app 으로 들어가 sudo 로 올라갔다');
    assert.deepEqual([why(t, 'root'), (await says([t], 'root'))[0].slice(0, 2), events(t, 'root', 'cur-reject')], ['', ['rejected', 'rejected'], [{ op_id: null, value: null }]], what); assert.equal(db.get("SELECT COUNT(*) AS n FROM attempts WHERE key = ? AND account IN ('root', 'su:root')", t.key).n - tries, log.filter((x) => x.includes(':root/')).length, '대조는 시도 기록에 적지 않는다 — 서버에 쌓인 실패가 아니다');
    assert.equal((await B.plan(o.id)).ok, true); await B.wave(o.id); assert.deepEqual([B.st(o.id, t.key), sv.acc.root === 'Human-Set-0002!', sv.acc.root === await B.val(t.key, 'root'), why(t, 'root')], [['changed', ''], false, true, undefined], `사람이 넣은 root 를 남겨 두고 끝나지 않는다 — ${what}`); await close(o.id);
  }
});

test('해시가 같으면 맞는 값이다 — 직접 로그인되던 서버가 뒤에 root 로그인을 막아 거부해도 · su 가 거부해도(wheel 만 받는 su) 표지를 달지 않고 같은 작전이 다시 바꾸지 않는다', async () => {
  const { t, sv } = one({ hash: true, noDirect: [] }); await run('root 로 들어가 바꿈', t, sv, { ...AS('root', 'app'), campaign: '작전 ㄱ' }, ROOT_FIRST); assert.equal(L.loggedInAs(db, t.key).includes('root'), true, '전제 — root 로 들어갔다'); const root = sv.acc.root; sv.noDirect = ['root']; sv.log = [];
  const o = await B.mk('같은 작전 — app 도', [t], { accounts: { linuxLogin: ['root', 'app'], root: true, loginSelf: true, extra: ['app'] }, campaign: '작전 ㄱ', candidates: [C[0]] }); await B.precheck(o.id); assert.deepEqual([rootTries(sv).length, why(t, 'root'), (await says([t], 'root'))[0].slice(0, 2)], [1, undefined, ['ok', 'ok']], '직접 로그인은 거부됐지만 값은 맞다');
  assert.equal((await B.plan(o.id)).ok, true); await B.wave(o.id); assert.deepEqual([B.st(o.id, t.key), sv.acc.root === root], [['changed', ''], true], 'root 는 이 작전에서 이미 끝났다'); await close(o.id);
  // 맞던 root 값의 su 가 먼저 나가는 서버(누구의 비밀번호를 묻는 sudo 인지 모른다 — 앞 판의 조사 기록에는 그 칸이 없다) — su 를 막아 둔 서버는 맞는 값도 거부한다
  const w = one({ hash: true, probe: { askCost: true } }); await run('첫 회차', w.t, w.sv, AS('app')); db.run("UPDATE survey SET accounts = json_remove(accounts, '$.sudoSelf') WHERE key = ?", w.t.key); w.sv.su = () => 'reject'; w.sv.log = []; assert.deepEqual(await look('다음 작전', w.t, [C[0]], AS('app')), ['pending', '']); assert.deepEqual([w.sv.log.filter((x) => /su root|hash/.test(x)), why(w.t, 'root')], [['ssh:su root/?', 'ssh:hash root'], undefined], 'su 는 거부했지만 값은 맞다');
});

test('대조하지 못했으면 모름이다 — 표지를 새로 달지 않는다(도구가 없음 · 잠긴 칸 · 옛 엣지 · 시한이 얼마 남지 않음). 로그인의 답은 예전대로 믿는다', async () => {
  const human = async (o, turn = null, exec = null, names = ['app']) => { const { t, sv } = one({ hash: true, ...o }); await run('첫 회차', t, sv, AS(...names), ROOT_FIRST); sv.acc = { app: HUMAN, root: 'Human-Set-0002!' }; Object.assign(sv, o.later); assert.deepEqual(await look('다음 작전', exec ? { ...t, exec } : t, [HUMAN], AS(...names), turn), ['pending', '']); return why(t, 'root'); };
  assert.equal(await human({ later: { hash: 'unknown' } }), undefined, '도구가 없다'); assert.equal(await human({ later: { hash: false } }), undefined, '대조를 모르는 통로'); assert.equal(await human({ later: {} }), '', '전제 — 대조하면 단다');
  assert.equal(await human({ later: {} }, true, 'edge:e1'), '', '엣지가 대조해도 같다'); assert.equal(await human({ later: {} }, async (job, targets) => ({ ok: true, results: (await B.X.runBatch({ mode: job.kind, targets }, { concurrency: 1 })).map((r) => { const { rootCur: _r, ...survey } = r.survey; return { ...r, survey }; }) }), 'edge:e1'), undefined, '대조를 모르는 옛 엣지');
  assert.equal(await human({ noDirect: [], later: { hash: 'unknown' } }, null, null, ['root', 'app']), '', 'root 로 들어가 본 적이 있는 서버의 거부는 대조가 없어도 믿는다');
});

test('엔진 — 해시 대조는 sudo 로 올라간 점검에서 원장의 값 하나만 본다(변경 단계 · su 나 root 로 들어간 서버 · 바꿀 것이 없는 서버 · 시한이 얼마 남지 않은 점검에서는 하지 않는다)', async () => {
  const { runTarget } = await import('../src/pwrotate/engine.js'); const real = Date.now;
  const go = async ({ mode = 'precheck', tries = [{ account: 'app', fp: 'fA', value: 'a' }], rootTries = [{ fp: 'f1', value: 'old' }, { fp: 'f2', value: 'mine', cur: true }], want = { root: true, login: false, extra: [] }, esc = 'none', sudo = 'ok', su = () => 'reject', hash = 'ok', late = 0, plan = { root: 'New-Value-0001!' } } = {}) => {
    const log = []; const session = { family: 'linux', async probe() { if (late) { const at = real(); Date.now = () => at + late; } return { uid: 1000, escalation: esc, accounts: { app: 'local', root: 'local' }, uses: {}, askCost: false }; }, async trySudo() { log.push('sudo'); return sudo; }, async trySu(a, v) { log.push(`su ${a}/${v}`); return su(v); },
      async verifyHash(p) { log.push(`hash ${p.account}/${p.value}`); return hash; }, async change(p) { log.push(`change ${p.account}`); return { ok: true }; }, rekey() {}, async close() {} };
    try { const r = await runTarget({ async open(_t, account) { if (account === 'root') session.probe = async () => ({ uid: 0, escalation: 'root', accounts: { root: 'local' }, uses: {} }); return { login: 'ok', session }; } }, { key: 'k', family: 'linux', tries, rootTries, want, plan, planFps: { root: 'fN' }, opts: {} }, mode); return [log.filter((x) => x.startsWith('hash')), r.survey?.rootCur, r.attempts.filter((a) => a.result !== 'ok')]; } finally { Date.now = real; }
  };
  assert.deepEqual(await go(), [['hash root/mine'], true, []]); assert.deepEqual(await go({ hash: 'reject' }), [['hash root/mine'], false, []], '다르다 — 시도로 적지 않는다'); assert.deepEqual(await go({ esc: 'sudo-nopasswd' }), [['hash root/mine'], true, []]);
  assert.deepEqual(await go({ hash: 'unknown' }), [['hash root/mine'], undefined, []]); assert.deepEqual(await go({ hash: 'unknown:2' }), [['hash root/mine'], undefined, [1, 2].map(() => ({ account: 'app', fp: 'fA', result: 'lost', by: 'sudo' }))], '승격에서 끝났다 — 승격에 넣은 값의 실패로 센다');
  assert.deepEqual(await go({ rootTries: [{ fp: 'f1', value: 'old' }] }), [[], undefined, []], '원장이 모르는 root — 후보는 대조하지 않는다'); assert.deepEqual((await go({ sudo: 'not-allowed', su: (v) => (v === 'mine' ? 'ok' : 'reject') })).slice(0, 2), [[], undefined], 'su 로 올라갔다 — 그 su 가 답이다');
  assert.deepEqual((await go({ tries: [{ account: 'root', fp: 'f9', value: 'x' }] })).slice(0, 2), [[], undefined], 'root 로 들어갔다'); assert.deepEqual((await go({ want: { root: false, login: false, extra: [] } })).slice(0, 2), [[], undefined], '바꿀 것이 없다(제외)');
  assert.deepEqual((await go({ mode: 'change' }))[0], ['hash root/New-Value-0001!'], '변경 단계의 대조는 새 값의 확인뿐이다'); assert.deepEqual([(await go({ late: 41_000 }))[0], (await go({ late: 35_000 }))[0]], [[], ['hash root/mine']], '점검의 시한(90초)이 50초 넘게 남았을 때만');
});

test('어느 값을 대조할지는 중앙이 정한다 — 원장의 지금 값만 표시하고(후보 · 다시 등록한 같은 서버의 값은 아니다), 표시한 값이 없으면 엣지의 답을 듣지 않는다', async () => {
  const st = { rejected: new Set(), rejectsTotal: 0 }; const p = (values, o = {}) => B.O.pickTries({ accounts: ['app'], values, st, limit: { perAccount: 9, perTarget: 9 }, comboOnly: false, wantSu: true, family: 'linux', ...o }).rootTries.map((x) => [x.fp, x.sure === true, x.cur === true]);
  const v = (fp, account, o = {}) => ({ fp, value: fp, account, ...o }); assert.deepEqual(p([v('f1', 'root'), v('f2', null)]), [['f1', false, true], ['f2', false, false]]); assert.deepEqual(p([v('f2', null), v('f1', 'root', { left: true })]), [['f2', false, false], ['f1', false, true]], '뒤로 보낸 원장 값도 원장 값이다');
  assert.deepEqual(p([v('f1', 'root', { other: true }), v('f2', null)]), [['f1', false, false], ['f2', false, false]], '번호가 다른 기록의 값 — 이 기록에 표지를 달 줄이 없다'); assert.deepEqual(p([v('f1', 'root'), v('f2', null)], { st: { ...st, okBefore: new Set(['su:root\nf1']) } }), [['f1', true, true], ['f2', false, false]]); assert.deepEqual(p([v('f3', 'app'), v('f2', null)]), [['f2', false, false]]);
  const { sanitizeResults } = await import('../src/pwrotate/sanitize.js'); const cur = (x) => { const s = sanitizeResults('precheck', [{ key: 'k', state: 'pending', attempts: [], survey: { login: 'ok', account: 'app', fp: 'f'.repeat(16), rootCur: x } }], ['k']).get('k').survey; return Object.hasOwn(s, 'rootCur') ? s.rootCur : '없음'; }; assert.deepEqual([true, false, 'false', 0, null, undefined].map(cur), [true, false, '없음', '없음', '없음', '없음']);
  // 원장의 값이 후보의 맨 앞이 아닐 때도 그 값의 답으로 읽는다(root 는 로그인에만 쓴 회차 — 이번 후보에 없는 값이라 뒤로 간다)
  const z = one({ hash: true, noDirect: [], acc: { app: C[0], root: C[1], svc: C[2] } }); await run('svc 만', z.t, z.sv, { accounts: { linuxLogin: ['root'], root: false, loginSelf: false, extra: ['svc'] } }); assert.ok(L.loggedInAs(db, z.t.key).includes('root')); z.sv.noDirect = ['root']; z.sv.acc.root = HUMAN; z.sv.log = [];
  let sent = []; assert.deepEqual(await look('app 으로', { ...z.t, exec: 'edge:e1' }, [C[0], C[3]], AS('app'), async (job, targets) => { sent = targets[0].rootTries.map((x) => [x.value, x.cur === true]); return { ok: true, results: await B.X.runBatch({ mode: job.kind, targets }, { concurrency: 1 }) }; }), ['pending', '']);
  assert.deepEqual([sent, z.sv.log.filter((x) => /su root|hash/.test(x)), why(z.t, 'root')], [[[C[0], false], [C[3], false], [C[1], true]], ['ssh:hash root'], '']);
  const { t, sv } = one(); const lie = async (job, targets) => ({ ok: true, results: (await B.X.runBatch({ mode: job.kind, targets }, { concurrency: 1 })).map((r) => ({ ...r, survey: { ...r.survey, rootCur: false } })) }); assert.deepEqual(await look('원장이 모르는 서버', { ...t, exec: 'edge:e1' }, [C[0]], AS('app'), lie), ['pending', '']); assert.equal(why(t, 'root'), undefined, '원장에 root 가 없다'); assert.ok(sv.log.length);
});

test('시도 기록에 함께 넘긴 대조의 답 — 그 서버의 root · 그 값에만 듣고, 그 사이 원장의 값이 바뀌었으면 버린다', async () => {
  const at = async (rows, root, { cur = HUMAN } = {}) => {
    const { t } = one(); for (const a of ['root', 'app']) db.run("INSERT INTO ledger (key, account, kind, cur, phase, verified_at, updated_at) VALUES (?,?,'vm-linux',?,'verified',1,1)", t.key, a, sealAlways(cur)); const fp = await L.fingerprint(HUMAN);
    const n0 = db.get('SELECT COUNT(*) AS n FROM attempts').n; await L.recordAttempts('x3', rows.map(([account, result]) => ({ key: t.key, account, fp, result })), { root: { key: t.key, fp, ...root } }); return [why(t, 'root'), why(t, 'app'), db.get('SELECT COUNT(*) AS n FROM attempts').n - n0];
  };
  const app = ['app', 'reject']; assert.deepEqual(await at([app], { same: false }), ['', '', 1], '넣어 보지 않았어도 틀린 값이다 · 다른 계정은 제 답대로'); assert.deepEqual(await at([['root', 'reject'], ['su:root', 'reject'], app], { same: true }), [undefined, '', 3], '어느 길에서 거부됐든 맞는 값이다(시도 기록에는 남는다)');
  assert.deepEqual(await at([app], { same: false }, { cur: 'Other-Value-0001!' }), [undefined, undefined, 1], '원장의 값이 그 사이 달라졌다'); assert.deepEqual(await at([['root', 'reject']], { same: true, key: 'vm:vc1:other' }), ['', undefined, 1], '다른 서버의 대조는 이 서버의 답이 아니다'); assert.deepEqual(await at([['root', 'reject']], { same: true, fp: 'x'.repeat(16) }), ['', undefined, 1], '다른 값의 대조도 아니다');
});

/* ── 6B-5 — 다른 줄의 회차가 다른 값으로 들어갔다 ───────────────────────────── */

test('사람이 서버에서 바꾼 로그인 계정 — 다른 등록 줄의 회차가 그 값으로 들어갔으면 앞 줄의 값은 옛 값이다(두 줄 모두 ‘결과 확인 필요’ · 다시 바꾸면 풀린다)', async () => {
  for (const vmFirst of [true, false]) {
    const w = two(); const [a, b] = vmFirst ? [w.vm, w.bm] : [w.bm, w.vm]; await run('첫 회차', a, w.sv); assert.deepEqual(await says([a, b], 'app'), [OK, OK]);
    w.sv.acc.app = HUMAN; await run('다른 줄은 root 만', b, w.sv, ROOT_ONLY); assert.equal(w.sv.acc.app, HUMAN, '전제 — app 은 사람이 넣은 값이다');
    assert.deepEqual([why(a, 'app'), events(a, 'app', 'cur-elsewhere')], ['elsewhere', [{ op_id: null, value: null }]], '표지 하나 · 이력 한 줄(회차 번호와 값은 싣지 않는다)');
    assert.deepEqual([await says([a, b], 'app'), await says([b, a], 'app'), await says([{ ...a, twin: null }], 'app')], [[MOVED, MOVED], [MOVED, MOVED], [MOVED]], vmFirst ? 'VM 줄이 먼저' : '등록 줄이 먼저');
    await run('또 root 만', b, w.sv, ROOT_ONLY); assert.equal(events(a, 'app', 'cur-elsewhere').length, 1, '이력은 처음 한 번'); await run('이번에는 app 도', b, w.sv); assert.deepEqual(await says([a, b], 'app'), [OK, OK], '다시 바꾸면 풀린다');
  }
});

test('주소만 같은 **다른 서버**의 회차가 지나가도 맞는 값은 옛 값이 아니다(이름이 다르다 · 포트를 넘겨주거나 나눠 쓰는 주소) — 두 줄의 현황 · 다음 점검 · 재검증이 그대로다', async () => {
  /** 한 주소의 두 서버 — VM 줄은 게스트 작업으로 a 에, 등록 줄은 SSH 로 b 에 닿는다. */
  const apart = (o) => {
    const w = two({}, false, o); const a = w.sv; const b = { acc: { app: C[2], root: C[3] }, sudo: 'ok', log: [] }; const to = (kind, sv) => { const c = B.chan(kind); const at = (f) => (t, ...x) => { B.servers.set(t.host, sv); return f(t, ...x); }; return { ...c, open: at(c.open), validate: at(c.validate) }; };
    B.X._setChannelsForTest(() => ({ ssh: to('ssh', b), guest: to('guest', a), winrm: to('winrm', b), idrac: to('idrac', b) })); return { ...w, a, b };
  };
  for (const port of [2222, 22]) {
    const w = apart({ name: `db-${port}`, port }); const id = await run('VM 둘 다', w.vm, w.a); await run('등록 줄은 root 만', w.bm, w.b, ROOT_ONLY); assert.deepEqual([w.a.acc.app === await B.val(w.vm.key, 'app'), w.b.acc.app], [true, C[2]], '전제 — VM 의 원장 값은 그 서버의 지금 값이고, 등록 줄은 제 서버의 값으로 들어갔다');
    assert.deepEqual([why(w.vm, 'app'), (await says([w.vm, w.bm], 'app'))[0]], [undefined, OK], `포트 ${port}`); w.a.log = []; assert.deepEqual([await look('다음 분기 — 다른 서버들의 후보만', w.vm, [C[3], C[4]], ROOT_ONLY), w.a.log.splice(0)[0]], [['pending', ''], 'guest:app/?'], '원장의 값부터 넣어 통과한다');
    await B.verify(id, { re: true }); assert.deepEqual([B.st(id, w.vm.key)[0], w.a.log.includes('guest:app/?')], ['changed', true], '첫 회차의 재검증도 그 값으로 들어가 본다'); await B.reset({ perAccountTries: 3, perTargetTries: 5 });
  }
  const s = apart({ port: 2222 }); await run('VM 둘 다', s.vm, s.a); await run('등록 줄은 root 만', s.bm, s.b, ROOT_ONLY); assert.equal(why(s.vm, 'app'), 'elsewhere', '이름까지 같으면 포트가 달라도 같은 서버로 본다');
});

test('같은 값으로 들어갔으면 옛 값이 아니다 — 표지를 달지 않고, 앞서 달린 표지도 거둔다(스냅샷으로 되돌아온 서버)', async () => {
  const w = two(); await run('첫 회차', w.vm, w.sv); const mine = w.sv.acc.app; await run('등록 줄은 root 만', w.bm, w.sv, ROOT_ONLY); assert.equal(why(w.vm, 'app'), undefined); assert.deepEqual(await says([w.vm, w.bm], 'app'), [OK, OK]);
  w.sv.acc.app = HUMAN; await run('사람이 바꾼 뒤', w.bm, w.sv, ROOT_ONLY); assert.equal(why(w.vm, 'app'), 'elsewhere'); w.sv.acc.app = mine; await run('되돌아온 뒤', w.bm, w.sv, ROOT_ONLY);
  assert.equal(why(w.vm, 'app'), undefined); assert.deepEqual(await says([w.vm, w.bm], 'app'), [OK, OK]);
});

test('표지를 달지 않는 것 — 로그인에만 쓴 줄(확인한 적 없는 값) · 이미 거부된 값 · 열지 못하는 값 · 그 로그인보다 뒤에 확인된 값', async () => {
  const w = two(); await run('두 줄 다 root 만 — VM', w.vm, w.sv, ROOT_ONLY); w.sv.acc.app = HUMAN; await run('두 줄 다 root 만 — 등록', w.bm, w.sv, ROOT_ONLY); assert.equal(why(w.vm, 'app'), undefined);
  assert.deepEqual(await says([w.vm, w.bm], 'app'), [['ok', 'none', 'login-only', true], ['ok', 'none', 'login-only', true]], '아무도 바꾸지 않은 계정이다 — 확인할 것이 없다');
  const r = two(); await run('첫 회차', r.vm, r.sv); r.sv.acc.app = HUMAN; const o = await B.mk('VM 줄의 점검', [r.vm], { ...ROOT_ONLY, candidates: Object.values(r.sv.acc) }); await B.precheck(o.id); await close(o.id); assert.equal(why(r.vm, 'app'), '', '전제 — 그 줄의 점검에서 거부됐다');
  await run('등록 줄은 root 만', r.bm, r.sv, ROOT_ONLY); assert.equal(why(r.vm, 'app'), '', '‘거부됨’ 은 그대로다'); assert.deepEqual((await says([r.vm, r.bm], 'app')).map((x) => x[1]), ['rejected', 'rejected']);
  const direct = async (x, change) => { await run('첫 회차', x.vm, x.sv); const id = await run('등록 줄은 root 만', x.bm, x.sv, ROOT_ONLY); assert.equal(why(x.vm, 'app'), undefined, '전제'); change(id); const fp = await L.fingerprint(HUMAN); await L.noteLogin(id, x.bm.key, [{ account: 'app', fp, result: 'ok' }], new Map([[fp, HUMAN]])); return why(x.vm, 'app'); };
  assert.equal(await direct(two(), () => {}), 'elsewhere', '대조 — 아무 사정이 없으면 단다');
  assert.equal(await direct(two(), () => { db.run('DELETE FROM twins'); }), 'elsewhere', '짝 표가 없던 판이 만든 회차는 그 줄에 적힌 짝을 본다');
  assert.equal(await direct(two(), () => { db.run("UPDATE ledger SET cur = ? WHERE key LIKE 'vm:%' AND account = 'app'", `${sealAlways('x').slice(0, -6)}AAAAAA`); }), undefined, '열지 못하는 값은 견줄 수 없다');
  assert.equal(await direct(two(), () => { db.run("UPDATE ledger SET verified_at = ? WHERE key LIKE 'vm:%' AND account = 'app'", Date.now() + 1000); }), undefined, '그 뒤에 확인된 값이다');
  assert.equal(await direct(two(), (id) => { db.run('UPDATE op_targets SET started_at = NULL WHERE op_id = ?', id); }), undefined, '언제 들어갔는지 모르면 앞뒤를 말하지 않는다');
  assert.equal(await direct(two(), () => { db.run('UPDATE twins SET cur = 0'); }), undefined, '지금은 다른 서버인 기록이다');
});

test('디렉터리 계정으로 들어간 값은 그 서버의 비밀번호가 아니다 — 앞 줄의 표지를 만들지 않는다', async () => {
  const w = two(); await run('첫 회차', w.vm, w.sv); w.sv.acc.app = 'Directory-Pw-01!'; w.sv.dir = ['app']; await run('등록 줄은 root 만', w.bm, w.sv, ROOT_ONLY);
  assert.deepEqual([B.led(w.bm.key, 'app'), why(w.vm, 'app')], [undefined, undefined]);
});

test('su 로 확인된 root 도 같다 — root 를 바꾸지 않는 회차라도 앞 줄의 root 가 옛 값임을 안다', async () => {
  const w = two({ sudo: 'not-allowed', noDirect: ['root'] }); await run('첫 회차', w.vm, w.sv); w.sv.acc.root = HUMAN; await run('등록 줄은 app 만', w.bm, w.sv, { accounts: { linuxLogin: ['app'], root: false, loginSelf: true } });
  assert.deepEqual([w.sv.acc.root, B.led(w.bm.key, 'root'), why(w.vm, 'root')], [HUMAN, undefined, 'elsewhere']); assert.deepEqual((await says([w.vm, w.bm], 'root')).map((x) => x.slice(0, 3)), [MOVED.slice(0, 3), MOVED.slice(0, 3)]);
});

test('Windows 는 이름의 대소문자만 다른 계정이 한 계정이다', async () => {
  const w = two({ acc: { Administrator: C[0] } }, true); const W = (name) => ({ accounts: { winLogin: [name], root: true, loginSelf: true } }); await run('첫 회차', w.vm, w.sv, W('Administrator')); assert.deepEqual(await says([w.vm, w.bm], 'administrator'), [OK, OK]);
  w.sv.acc = { Administrator: HUMAN, administrator: HUMAN, svc: C[2] }; await run('등록 줄은 svc 만', w.bm, w.sv, { accounts: { winLogin: ['administrator'], root: true, loginSelf: false, extra: ['svc'] } }); assert.equal(w.sv.acc.administrator, HUMAN, '전제 — 로그인 계정은 그대로다');
  assert.equal(why(w.vm, 'Administrator'), 'elsewhere');
});

test('같은 작전의 ‘끝난 서버’ 가 아니게 된다 — 사람이 바꾼 계정만 다시 바꾼다(앞서 바꾼 root 는 그대로)', async () => {
  const w = two({ acc: { app: C[0], root: C[1], svc: C[2] } }); await run('작전 가', w.vm, w.sv); const again = async (name) => { const o = await B.mk(name, [w.vm], { ...BOTH, campaign: '작전 가', candidates: Object.values(w.sv.acc) }); const st = B.st(o.id, w.vm.key); return { o, st }; };
  const before = await again('작전 가'); assert.equal(before.st[0], 'skipped', '전제 — 이 작전에서 끝난 서버다'); await close(before.o.id);
  w.sv.acc.app = HUMAN; const root = w.sv.acc.root; await run('등록 줄은 svc 만', w.bm, w.sv, { accounts: { linuxLogin: ['app'], root: false, loginSelf: false, extra: ['svc'] } }); assert.deepEqual([why(w.vm, 'app'), why(w.vm, 'root')], ['elsewhere', undefined]);
  const next = await again('작전 가'); assert.equal(next.st[0], 'pending'); await B.precheck(next.o.id); assert.equal((await B.plan(next.o.id)).ok, true); await B.wave(next.o.id); assert.deepEqual(B.st(next.o.id, w.vm.key), ['changed', '']); await close(next.o.id);
  assert.deepEqual([w.sv.acc.root === root, w.sv.acc.app === HUMAN], [true, false]); assert.deepEqual(await says([w.vm, w.bm], 'app'), [OK, OK]);
});

test('결과를 못 받은 변경을 검증하러 들어갔을 때도 — 엣지의 결과가 오지 않았으면 검증이 그 자리다', async () => {
  const w = two(); await run('첫 회차', w.vm, w.sv); w.sv.acc.app = HUMAN; const t = { ...w.bm, exec: 'edge:e1' }; const o = await B.mk('엣지 회차', [t], { ...ROOT_ONLY, candidates: Object.values(w.sv.acc) });
  const turn = async (start, make, x) => { const r = await start(); await B.edgeTurn('e1', make, x); await r.done; };
  await turn(() => B.R.startPrecheck(o.id)); assert.equal((await B.plan(o.id)).ok, true); await turn(() => B.R.startWave(o.id, { by: 'alice' }), null, { lose: true }); assert.equal(B.st(o.id, t.key)[0], 'sent', '전제 — 결과를 모른다'); assert.equal(why(w.vm, 'app'), undefined, '들어갔다는 답이 없다');
  await turn(() => B.R.startVerify(o.id)); assert.equal(B.st(o.id, t.key)[0], 'changed'); assert.equal(why(w.vm, 'app'), 'elsewhere'); await close(o.id);
});

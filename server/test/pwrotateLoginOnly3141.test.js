import './_isolateConfig.js';
/**
 * pwrotateLoginOnly3141.test.js — v3.141: 회차가 **로그인에만 쓰고 바꾸지 않은** 계정은 서버의 상태를 정할 때 세지 않는다(5차 반증 5B-1).
 *   보내기 직전에 거쳐 들어갈 값을 남기려고 그 계정의 줄도 원장에 두는데(`ledger.noteKnownCurrent`), 정책 준수 현황과 대상 탭이 그 줄까지 세어 — root 만 바꾸는 회차(‘로그인에 쓴 계정도 바꾼다’ 끔)를 돌린 서버가 모두
 *   ‘변경 기록 없음’ 이 됐다. 바꾸려고 예정했다가 못 바꾼 계정은 그대로 센다(있는 줄 아는 계정이 난수가 아니다 — 빼면 거짓 준수다).
 *   ‘로그인에만 썼다’ 는 붙이고 떼는 표지가 아니라 **이력이** 답한다(6차 반증 6B-3·4·6): 표지만 믿던 판은 한 서버의 두 줄이 다른 답을 냈고, 그 등록을 지우거나 판을 내렸다 올리면 바꾸지 못한 계정이 셈에서 빠졌다.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('loginonly', { source: 'live' }); const { C, db } = B;
const P = await import('../src/pwrotate/policyView.js'); const V = await import('../src/pwrotate/views.js');
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset());

let n = 0; const ROOT_ONLY = { accounts: { linuxLogin: ['app'], root: true, loginSelf: false } }; const BOTH = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } };
const close = (id) => B.R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } });
const srv = (o = {}) => { n += 1; const t = B.lin(`lo${n}`, { ip: `10.94.5.${n}` }); const sv = { acc: { app: C[0], root: C[1] }, sudo: 'ok', log: [], ...o }; B.put(t, sv); return { t, sv }; };
const run = async (name, t, acc, extra = {}) => { const { secrets = {}, ...cfg } = { ...acc, ...extra }; const o = await B.mk(name, [t], cfg); await B.precheck(o.id); const p = await B.plan(o.id, secrets); assert.equal(p.ok, true, JSON.stringify(p)); await B.wave(o.id); const s = B.st(o.id, t.key); await close(o.id); return s; };
const see = async (t) => { const v = await P.policyRows('os', { _loaded: { rows: [t], vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } }); const r = v.rows[0]; return { r, all: Object.fromEntries(r.accounts.map((a) => [a.account, [a.status, a.why || '', !!a.gone]])), csv: P.policyCsv(v) }; };
const WHY = '로그인에만 쓰고 이 포탈이 바꾸지 않은 계정입니다 — 서버의 상태를 정할 때 세지 않습니다';

test('root 만 바꾼 서버는 ‘난수 적용됨’ 이다 — 로그인에만 쓴 계정은 까닭과 함께 보이고 세지 않는다', async () => {
  const { t, sv } = srv(); assert.deepEqual(await run('root 만', t, ROOT_ONLY), ['changed', '']); assert.deepEqual([sv.acc.app === C[0], sv.acc.root === C[1]], [true, false], '전제 — root 만 바뀌었다');
  assert.equal(db.get("SELECT cur IS NOT NULL AS c FROM ledger WHERE key = ? AND account = 'app'", t.key)?.c, 1, '전제 — 들어갈 때 쓴 값은 원장에 남아 있다(재검증이 이 계정으로 들어간다)');
  const s = await see(t); assert.deepEqual([s.r.status, s.r.note, s.all], ['ok', '', { root: ['ok', '', false], app: ['none', 'login-only', true] }]);
  assert.equal(s.r.accounts.find((a) => a.account === 'app').whyText, WHY); assert.equal(s.csv.includes('app'), true, 'CSV 에도 계정은 남는다');
});

test('그 계정을 바꾸려고 예정한 뒤부터는 센다 — 바꾸지 못했으면 ‘변경 기록 없음’ · 바꿨으면 ‘난수 적용됨’ · 다음 회차가 로그인에만 써도 바꾼 기록은 그대로다', async () => {
  const { t, sv } = srv({ change: ({ account }) => (account === 'app' ? 'policy' : 'ok') }); await run('첫 회차', t, ROOT_ONLY); assert.equal((await see(t)).r.status, 'ok');
  assert.deepEqual((await run('둘째 회차 — app 은 거절됨', t, BOTH))[0] === 'changed', false, '전제 — 로그인 계정은 바뀌지 않았다'); const mid = await see(t); assert.deepEqual([mid.r.status, mid.all.app], ['none', ['none', '', false]], '바꾸려다 못 바꾼 계정은 세어야 한다');
  delete sv.change; assert.deepEqual(await run('셋째 회차', t, BOTH), ['changed', '']); assert.deepEqual((await see(t)).all, { root: ['ok', '', false], app: ['ok', '', false] });
  assert.deepEqual(await run('넷째 회차 — 다시 root 만', t, ROOT_ONLY), ['changed', '']); assert.deepEqual((await see(t)).all, { root: ['ok', '', false], app: ['ok', '', false] }, '난수로 바꾼 계정은 그 뒤 로그인에만 써도 센다');
});

test('대상 탭 — root 만 바꾸는 작전에서 이미 끝난 서버가 다음 회차를 만들 때 꺼져 있었으면 ‘제외’ 가 아니라 원장의 결과(변경 · 검증됨)로 보인다', async () => {
  const { t } = srv(); const camp = { campaign: '작전 하나' }; assert.deepEqual(await run('첫 회차', t, ROOT_ONLY, camp), ['changed', '']);
  const off = { ...t, channel: 'none', noChannel: 'vm-off', power: 'off' }; const o = await B.mk('둘째 회차', [off], { ...ROOT_ONLY, ...camp }); assert.equal(B.st(o.id, t.key)[0], 'excluded', '전제 — 통로가 없어 제외됐다'); await close(o.id);
  const r = (await V.targetsWithStatus('os', { _load: async () => ({ rows: [off], vcenters: [], gaps: null }) })).rows[0]; assert.deepEqual([r.last, r.ledger.phase, r.ledger.accounts], [null, 'verified', 1]);
});

/* ── 6차 반증 — ‘로그인에만 썼다’ 의 증거 · 같은 서버의 두 줄 · 등록을 지운 뒤 ───────────────────── */

const LOST = '이 포탈이 적어 둔 것과 다른 비밀번호가 이 서버에서 확인됐지만 그 값을 넣은 기록을 찾지 못했습니다 — 지금 비밀번호가 난수인지 확인하세요. 표시된 계정의 비밀번호를 다시 바꾸면 이 표시가 사라집니다(로그인에만 쓰는 회차는 그 계정을 바꾸지 않습니다)';
const RULE = { method: 'compose', rule: { tokens: [{ type: 'host', from: 'tail', n: 3, case: 'keep' }, { type: 'secret' }] }, secrets: { secret: 'Zq9!Zq9!Zq9!Zq9!' } };
const NOT_APP = ({ account }) => (account === 'app' ? 'policy' : 'ok'); const tick = () => new Promise((r) => { setTimeout(r, 5); });
/** 한 서버의 두 줄(VM · 등록된 물리 서버) — vmOnly · bmOnly = 상대 줄이 목록에 없을 때. know() = 지금 비밀번호를 아는 사람이 넣는 후보. name · port · corp = 등록 줄의 이름 · SSH 포트 · 법인(주지 않으면 VM 과 같은 이름 · 22 · 같은 법인). */
const two = ({ name = '', port = 22, corp = '' } = {}) => {
  const { t: vm, sv } = srv(); const seat = (o) => ({ host: vm.ip, vcUuid: '', vcAddr: '', vmUuid: '', ...o });
  Object.assign(vm, { reg: vm.key, seat: seat({ vcUuid: 'U-vc1', vcAddr: 'vc1.test', vmUuid: `I-${n}`, spot: `v\ni-${n}` }) });
  const bm = { ...vm, ...(name ? { name, hostName: name } : {}), ...(corp ? { corp, corpName: corp } : {}), key: `bm:lo${n}`, reg: `bm:lo${n}`, kind: 'bm-linux', channel: 'ssh', port, seat: seat({ spot: `p\n${vm.ip}\n${port}` }) }; delete bm.moref;
  const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); vm.twin = twin(bm); bm.twin = twin(vm);
  return { vm, bm, sv, vmOnly: { ...vm, twin: null }, bmOnly: { ...bm, twin: null }, know: () => ({ candidates: [...new Set([sv.acc.app, sv.acc.root, C[4]])] }) };
};
/** 줄마다 [서버의 상태, app 의 상태, app 의 까닭, app 을 세지 않는가]. */
const states = async (...rows) => { const v = await P.policyRows('os', { _loaded: { rows, vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } }); return v.rows.map((r) => { const a = r.accounts.find((x) => x.account === 'app') || {}; return [r.status, a.status, a.why || '', !!a.gone]; }); };
const IDLE = ['ok', 'none', 'login-only', true]; const OK = ['ok', 'ok', '', false]; const RULED = ['other', 'other', '', false]; const TRIED = ['none', 'none', '', false];
const marked = (r) => db.get("SELECT why FROM ledger_stale WHERE key = ? AND account = 'app'", r.key)?.why;

test('‘로그인에만 썼다’ 는 이력이 답한다 — 예정 · 확정 · 버린 이력이 하나라도 있으면 세고, 로그인 · 표지 · 열람의 이력은 바꾸려 한 것이 아니다', async () => {
  const { t } = srv(); await run('root 만', t, ROOT_ONLY); const with1 = async (event) => { const id = db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,'app',NULL,?,'')", Date.now(), t.key, event).lastInsertRowid; const s = (await states(t))[0]; db.run('DELETE FROM ledger_hist WHERE id = ?', id); return s; };
  for (const e of ['planned', 'verified', 'manual-unchanged', 'reverted', 'unchanged', 'closed']) assert.deepEqual(await with1(e), TRIED, `${e} — 이 포탈이 바꾸려 했다`);
  for (const e of ['known', 'cur-replaced', 'cur-reject', 'cur-elsewhere', 'cur-doubt', 'viewed-current', 'viewed-dropped']) assert.deepEqual(await with1(e), IDLE, `${e} — 로그인에만 썼다`);
  db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,'root',NULL,'planned','')", Date.now(), t.key); assert.deepEqual((await states(t))[0], IDLE, '다른 계정의 이력은 이 계정의 증거가 아니다');
  const other = srv(); db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,'app',NULL,'planned','')", Date.now(), other.t.key); assert.deepEqual((await states(t))[0], IDLE, '다른 서버의 이력도 아니다');
});

test('바꾸려다 못 바꾼 계정은 어느 판이 적었든 센다 — 표지를 남긴 판(v3.140.0) · 떼던 판 · 이력이 정리된 뒤 · 대상 탭의 계정 수', async () => {
  const { t, sv } = srv({ change: NOT_APP }); await run('root 만', t, ROOT_ONLY); await run('app 은 거절됨', t, BOTH); const how = (v) => db.run("UPDATE ledger SET how = ? WHERE key = ? AND account = 'app'", v, t.key);
  for (const v of ['login', null]) { how(v); assert.deepEqual((await states(t))[0], TRIED, `표지 ${v}`); }
  how('login'); const tab = async () => (await V.targetsWithStatus('os', { _load: async () => ({ rows: [t], vcenters: [], gaps: null }) })).rows[0].ledger.accounts; assert.equal(await tab(), 2, '대상 탭도 그 계정을 센다');
  const Pr = await import('../src/pwrotate/prune.js'); const far = Date.now() + 6 * 365 * 86_400_000; const n0 = db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND account = 'app'", t.key).n; await Pr.pruneOnce({ at: far });
  assert.deepEqual((await states(t))[0], TRIED, '이 판의 정리 뒤에도'); db.run("DELETE FROM ledger_hist WHERE key = ? AND account = 'app' AND value IS NULL", t.key); assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE key = ? AND account = 'app'", t.key).n < n0, true, '전제 — 값 없는 이력(예정)은 지워졌다');
  assert.deepEqual((await states(t))[0], TRIED, '배포판이 값 없는 이력을 모두 지운 뒤에도 — 버린 값의 이력이 남는다');
  how(null); const had = db.all("SELECT * FROM ledger_hist WHERE key = ? AND account = 'app'", t.key); db.run("DELETE FROM ledger_hist WHERE key = ? AND account = 'app'", t.key); assert.deepEqual((await states(t))[0], TRIED, '표지가 없는 줄은 이력이 하나도 없어도 센다(앞 판의 줄)');
  for (const h of had) db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, value, by) VALUES (?,?,?,?,?,?,?)', h.ts, h.key, h.account, h.op_id, h.event, h.value, h.by);
  delete sv.change; assert.deepEqual(await run('이번에는 바뀜', t, BOTH), ['changed', '']); how('login'); assert.deepEqual((await states(t))[0], OK, '방식 칸을 모르는 판이 바꾼 줄은 표지가 남는다 — 그래도 바꾼 기록대로다'); assert.equal(await tab(), 2);
});

test('같은 서버의 두 줄 — 한 줄이 로그인에만 쓴 계정을 다른 줄이 바꾸려다 못 바꿨으면 두 줄 모두 ‘변경 기록 없음’ 이다(어느 줄로 먼저 했든)', async () => {
  for (const vmFirst of [true, false]) {
    const w = two(); const [a, b] = vmFirst ? [w.vm, w.bm] : [w.bm, w.vm]; await run('root 만', a, ROOT_ONLY); assert.deepEqual(await states(w.vm, w.bm), [IDLE, IDLE]);
    w.sv.change = NOT_APP; await tick(); await run('app 은 거절됨', b, BOTH); assert.equal(w.sv.acc.app, C[0], '전제 — app 은 처음 값이다');
    assert.deepEqual(await states(w.vm, w.bm), [TRIED, TRIED], vmFirst ? 'VM 줄이 먼저' : '등록 줄이 먼저'); assert.deepEqual(await states(w.bm, w.vm), [TRIED, TRIED], '목록의 차례와 상관없다');
    db.run('DELETE FROM twins WHERE key IN (?,?)', w.vm.key, w.bm.key); assert.deepEqual([await states(w.vm, w.bm), await states(w.bm, w.vm)], [[TRIED, TRIED], [TRIED, TRIED]], '짝을 적어 둔 회차가 없어도(꺼진 채 바꾼 VM 등) 목록에 함께 있으면 같은 답이다');
  }
  // Windows 는 이름의 대소문자만 다른 줄이 한 계정이다 — 한 대상 안에서도 같다
  const idle = { account: 'Administrator', status: 'none', why: 'login-only', changedAt: null, gone: true }; const tried = { account: 'administrator', status: 'none', changedAt: null };
  assert.deepEqual([P.foldNames([idle, tried], 'windows'), P.foldNames([tried, idle], 'windows')], [[tried], [tried]]);
});

test('그 등록을 목록에서 지워도 답이 바뀌지 않는다 — 다른 줄이 app 에 무엇을 했든(규칙 조합 · 난수 · 못 바꿈 · 로그인에만 씀), 먼저 했든 나중에 했든', async () => {
  const cases = [['규칙 조합', { ...BOTH, ...RULE }, null, RULED], ['난수', BOTH, null, OK], ['못 바꿈', BOTH, NOT_APP, TRIED], ['로그인에만 씀', ROOT_ONLY, null, IDLE]];
  for (const [what, acc, change, want] of cases) for (const after1 of [true, false]) {
    const w = two(); const mine = () => run('VM 줄은 root 만', w.vm, ROOT_ONLY, w.know()); const theirs = async () => { if (change) w.sv.change = change; await run(`등록 줄 — ${what}`, w.bm, acc, w.know()); delete w.sv.change; };
    if (after1) { await mine(); await tick(); await theirs(); } else { await theirs(); await tick(); await mine(); }
    if (after1 && (what === '규칙 조합' || what === '난수')) assert.equal(marked(w.vm), 'elsewhere', '전제 — VM 줄의 값은 옛 값이다'); const name = `${what} · 등록 줄이 ${after1 ? '나중' : '먼저'}`;
    const both = await states(w.vm, w.bm); if (what === '규칙 조합' && after1) assert.deepEqual(both, [['other', 'other', '', false], ['other', 'other', '', false]]);
    assert.deepEqual(both.map((x) => x.slice(1)), [want.slice(1), want.slice(1)], `두 줄이 함께 있을 때 — ${name}`); assert.equal(both[0][0], both[1][0], `두 줄이 같은 답 — ${name}`); assert.deepEqual(await states(w.vmOnly), [both[0]], `등록 줄을 지운 뒤 — ${name}`);
  }
});

test('다른 기록에서 바뀐 것은 아는데 그 기록을 찾지 못하면 ‘결과 확인 필요’ 다 — 로그인에만 쓴 계정도 센다 · 표지가 없으면 세지 않는다', async () => {
  const w = two(); await run('VM 줄은 root 만', w.vm, ROOT_ONLY); await tick(); await run('등록 줄 — 규칙 조합', w.bm, { ...BOTH, ...RULE }, w.know()); assert.equal(marked(w.vm), 'elsewhere', '전제'); db.run('DELETE FROM twins WHERE key IN (?,?)', w.vm.key, w.bm.key);
  assert.deepEqual(await states(w.vmOnly), [['unknown', 'unknown', 'later-line', false]]); const s = await see(w.vmOnly); assert.equal(s.r.accounts.find((a) => a.account === 'app').whyText, LOST); assert.equal(s.r.note, LOST, '서버 줄의 까닭도 그 말이다');
  const { t } = srv(); await run('root 만', t, ROOT_ONLY); assert.deepEqual(await states(t), [IDLE], '같은 서버의 기록이 없는 보통 서버');
  // 그 기록의 값도 이미 옛 값이면 난수라고 하지 않는다(셋째 기록이나 로그인이 다른 값을 확인했다)
  const x = two(); await run('등록 줄 — 난수', x.bm, BOTH); await tick(); await run('VM 줄은 root 만', x.vm, ROOT_ONLY, x.know()); assert.deepEqual(await states(x.vmOnly), [OK], '전제'); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,'app',?,NULL,'elsewhere')", x.bm.key, Date.now());
  assert.deepEqual(await states(x.vmOnly, x.bmOnly), [['unknown', 'unknown', 'later-line', false], ['unknown', 'unknown', 'later-line', false]]);
  // 표지가 있는 줄이 둘이어도 같다 — 로그인에만 쓴 다른 줄은 할 말이 없다(그 말을 답으로 받으면 서로를 보고 ‘세지 않음’ 이 된다)
  const y = two(); const third = { ...y.bm, key: `${y.bm.key}b`, reg: `${y.bm.key}b`, twin: null }; await run('VM 줄은 root 만', y.vm, ROOT_ONLY); await run('등록 줄도 root 만', y.bm, ROOT_ONLY, y.know()); await tick(); await run('셋째 줄 — 규칙 조합', third, { ...BOTH, ...RULE }, y.know());
  assert.deepEqual([marked(y.vm), marked(y.bm)], ['elsewhere', 'elsewhere'], '전제'); assert.deepEqual((await states(y.vmOnly, y.bmOnly)).map((r) => r.slice(1)), [RULED.slice(1), RULED.slice(1)], '전제 — 찾으면 그 기록의 답이다');
  db.run('DELETE FROM twins WHERE key = ? OR other = ?', third.key, third.key); db.run('DELETE FROM recs WHERE key = ?', third.key); assert.deepEqual(await states(y.vmOnly, y.bmOnly), [['unknown', 'unknown', 'later-line', false], ['unknown', 'unknown', 'later-line', false]]);
  // 전에 같은 서버였을 뿐인 기록(maybe)은 이 서버의 답이 아니다 — 세지 않는다(배포판과 같다)
  const m = two(); await run('VM 줄은 root 만', m.vm, ROOT_ONLY); await tick(); await run('등록 줄 — 규칙 조합', m.bm, { ...BOTH, ...RULE }, m.know()); db.run('UPDATE twins SET cur = 0, named = 1 WHERE key IN (?,?)', m.vm.key, m.bm.key); db.run("DELETE FROM ledger_stale WHERE key = ?", m.vm.key); db.run("UPDATE ledger SET doubt = ? WHERE key = ? AND account = 'app'", Date.now() + 1000, m.vm.key);
  assert.deepEqual((await states(m.vmOnly))[0].slice(1), IDLE.slice(1));
});

/* 로그인에만 쓴 계정이 다른 기록에게서 받는 답 — 좋은 답은 확실한 기록에게서만 */

test('주소만 같은 **다른 서버**의 난수를 제 것이라 하지 않는다 — 이 포탈이 바꾼 적 없는 계정은 그대로 세지 않는다(화면 · 감사용 CSV · 한 줄을 지운 뒤)', async () => {
  for (const name of ['db-1', '']) for (const vmTurn of [true, false]) {
    const w = two({ name, port: 2222 }); const far = { acc: { app: C[2], root: C[3] }, sudo: 'ok', log: [] }; const at = (kind, sv) => { const c = B.chan(kind); const on = (f) => (t, ...x) => { B.servers.set(t.host, sv); return f(t, ...x); }; return { ...c, open: on(c.open), validate: on(c.validate) }; };
    B.X._setChannelsForTest(() => ({ guest: at('guest', w.sv), ssh: at('ssh', far), winrm: at('winrm', far), idrac: at('idrac', far) })); const know = (sv) => ({ candidates: [...new Set(Object.values(sv.acc))] });   // VM 줄은 게스트 작업으로 그 VM 에, 등록 줄은 포트를 넘겨 다른 서버에 닿는다
    const [mine, his] = vmTurn ? [[w.vm, w.sv], [w.bm, far]] : [[w.bm, far], [w.vm, w.sv]]; await run('이 줄은 root 만', mine[0], ROOT_ONLY, know(mine[1])); const kept = mine[1].acc.app; await run('다른 서버는 둘 다', his[0], BOTH, know(his[1])); await tick(); if (name) await run('이 줄은 root 만(또)', mine[0], ROOT_ONLY, know(mine[1]));   // 이름까지 같으면 한 서버로 본다 — 이 줄의 로그인이 상대의 값을 옛 값으로 적고 두 줄이 ‘결과 확인 필요’ 가 된다(pwrotateRootMark3141)
    assert.deepEqual([mine[1].acc.app === kept, his[1].acc.app === kept], [true, false], '전제 — 이 서버의 app 은 바뀐 적이 없다'); const what = `${name || '같은 이름'} · ${vmTurn ? 'VM 이' : '등록 줄이'} 로그인에만`; const v = await states(w.vm, w.bm); assert.deepEqual(v[vmTurn ? 0 : 1], IDLE, what); assert.deepEqual(await states(vmTurn ? w.vmOnly : w.bmOnly), [IDLE], `${what} — 상대 줄을 지운 뒤`);
    const csv = P.policyCsv(await P.policyRows('os', { _loaded: { rows: [w.vm, w.bm], vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } })).split('\r\n').filter((x) => x.includes('root: 난수 적용됨')); assert.equal(csv.length, 2); assert.equal(csv.filter((x) => x.includes(`app: 변경 기록 없음 — ${WHY}`)).length, 1, what);
  }
});

test('다른 기록의 답을 받는 규칙 — 나쁜 답은 언제나, 좋은 답은 이름까지 같고 법인이 같으며 SSH 포트가 22 인 짝과 번호만 다른 같은 서버에게서만', async () => {
  const kinds = [['이름까지 같다', {}, OK, OK], ['이름이 다르다', { name: 'db-1' }, OK, IDLE], ['포트가 22 가 아니다', { port: 2222 }, IDLE, IDLE], ['이름도 포트도 다르다', { name: 'db-1', port: 2222 }, IDLE, IDLE], ['법인이 다르다', { corp: 'vc9' }, IDLE, IDLE]];   // [함께 있을 때, 상대 줄을 지운 뒤]. 이름이 다른 짝에도 표지를 다는지는 여기서 정하지 않는다(stale.js) — 어느 쪽이든 답은 같다
  for (const [what, o, both, alone] of kinds) for (const [how, cfg, good] of [['난수', BOTH, true], ['규칙 조합', { ...BOTH, ...RULE }, false]]) for (const vmTurn of [true, false]) for (const later of [true, false]) {
    const w = two(o); const [me, him] = vmTurn ? [w.vm, w.bm] : [w.bm, w.vm]; const mine = () => run('이 줄은 root 만', me, ROOT_ONLY, w.know()); const theirs = () => run(`상대 줄 — ${how}`, him, cfg, w.know()); if (later) { await mine(); await tick(); await theirs(); if (!o.name) assert.equal(marked(me), 'elsewhere', '전제 — 표지가 있다'); } else { await theirs(); await tick(); await mine(); assert.equal(marked(me), undefined, '전제 — 표지가 없다'); }
    const say = [(await states(w.vm, w.bm))[vmTurn ? 0 : 1], (await states(vmTurn ? w.vmOnly : w.bmOnly))[0]]; assert.deepEqual(say.map((x) => x.slice(1)), (good ? [both, alone] : [RULED, RULED]).map((x) => x.slice(1)), `${what} · ${vmTurn ? 'VM 이' : '등록 줄이'} 로그인에만 · 상대는 ${how}(${later ? '나중' : '먼저'})`);
  }
  // 번호만 다른 같은 서버(지우고 다시 등록)는 짝이 아니라 그 서버다 — 포트가 22 가 아니어도 좋은 답을 받는다
  for (const [cfg, want] of [[BOTH, OK], [{ ...BOTH, ...RULE }, RULED]]) { const w = two({ port: 2222 }); const again = { ...w.bmOnly, key: `${w.bm.key}b`, reg: `${w.bm.key}b` }; await run('앞 번호', w.bmOnly, cfg, w.know()); await tick(); await run('새 번호 — root 만', again, ROOT_ONLY, w.know()); assert.deepEqual((await states(again))[0].slice(1), want.slice(1)); }
  // 지운 등록 줄의 포트는 원장에 적힌 것으로 안다 — 모르면(0 · 없음) 의심하지 않는다
  const x = two(); await run('등록 줄 — 난수', x.bm, BOTH, x.know()); await tick(); await run('VM 줄은 root 만', x.vm, ROOT_ONLY, x.know()); await states(x.vm, x.bm); const port = (p) => db.run("UPDATE ledger SET addr = changed_at || '|' || ? WHERE key = ? AND account = 'app'", `${x.vm.ip}${p}`, x.bm.key);
  for (const [p, want] of [['|22', OK], ['|2222', IDLE], ['|0', OK]]) { port(p); assert.deepEqual(await states(x.vmOnly), [want], `적힌 포트 ${p}`); }
  // 목록에 있는 줄은 등록부의 것으로 안다 — 원장이 포트를 적지 못한 기록이어도
  const y = two({ port: 2222 }); await run('등록 줄 — 난수', y.bm, BOTH, y.know()); await tick(); await run('VM 줄은 root 만', y.vm, ROOT_ONLY, y.know()); await states(y.vm, y.bm); db.run("UPDATE ledger SET addr = changed_at || '|' || ? WHERE key = ? AND account = 'app'", `${y.vm.ip}|0`, y.bm.key); assert.deepEqual((await states(y.vm, y.bm))[0], IDLE);
});

test('‘결과 확인 필요’ 의 안내대로 하면 사라진다 — 표시는 계정마다 붙는다: root 만 바꾸는 회차를 다시 돌리면 그대로고, 그 계정까지 바꾸면 사라진다', async () => {
  const w = two(); const say = async (...rows) => { const v = await P.policyRows('os', { _loaded: { rows, vcenters: [{ id: 'vc1', name: 'vc1' }], vcState: null } }); return v.rows.map((r) => [r.status, r.note, r.accounts.find((a) => a.account === 'app').whyText || '']); };
  await run('VM 줄 — 둘 다', w.vm, BOTH); w.sv.acc.app = 'Human-Set-0001!'; for (const again of ['등록 줄은 root 만', '같은 설정으로 다시']) { await tick(); assert.deepEqual(await run(again, w.bm, ROOT_ONLY, w.know()), ['changed', '']); assert.deepEqual(await say(w.vm, w.bm), [['unknown', LOST, LOST], ['unknown', LOST, LOST]], again); }   // 사람이 서버에서 app 을 바꿨다
  await tick(); assert.deepEqual(await run('app 까지', w.bm, BOTH, w.know()), ['changed', '']); assert.deepEqual(await say(w.vm, w.bm), [['ok', '', ''], ['ok', '', '']]);
  const src = fs.readFileSync(new URL('../src/pwrotate/policyView.js', import.meta.url), 'utf8'); const said = [...src.matchAll(/(\S+ \S+) 비밀번호를 다시 바꾸면 이 표시가 사라집니다/g)].map((m) => m[1]); assert.deepEqual(said, Array(4).fill('표시된 계정의'), '네 까닭의 글이 모두 계정을 말한다');
});

test('바꾸려다 못 바꾼 줄은 표지가 있어도 자기 답(변경 기록 없음)을 지킨다 — 다른 기록의 값이 거부됐거나 결과를 몰라도', async () => {
  const w = two(); w.sv.change = NOT_APP; await run('등록 줄 — app 은 거절됨', w.bm, BOTH); delete w.sv.change; await tick(); await run('VM 줄 — 둘 다', w.vm, BOTH, w.know()); assert.equal(marked(w.bm), 'elsewhere', '전제 — 등록 줄이 아는 app 의 값은 옛 값이다');
  assert.deepEqual((await states(w.bmOnly))[0], TRIED); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,'app',?,NULL,NULL)", w.vm.key, Date.now()); assert.deepEqual((await states(w.bmOnly))[0], TRIED, '그 값이 거부된 뒤에도');
  db.run('DELETE FROM ledger_stale WHERE key = ?', w.vm.key); db.run("UPDATE ledger SET phase = 'check' WHERE key = ? AND account = 'app'", w.vm.key); assert.deepEqual((await states(w.bmOnly))[0], TRIED, '보내고 결과를 모를 때도');
});

test('감사용 CSV 도 계정마다 화면과 같은 까닭을 말한다', async () => {
  const { t } = srv(); await run('root 만', t, ROOT_ONLY); const s = await see(t); const line = s.csv.split('\r\n').find((x) => x.includes(t.name)); assert.match(line, /root: 난수 적용됨\(무작위 · [^)]*\) \/ /); assert.equal(line.includes(`app: 변경 기록 없음 — ${WHY}`), true, line);
});

test('원장이 여러 쪽이어도 모두 읽는다(2,000줄씩 나눠 읽는다) — 표지는 그 줄과 같은 때에 읽는다', async () => {
  const N = 4_300; const at = Date.now(); const keys = Array.from({ length: N }, (_, i) => `vm:vcp:page${i}`);
  db.tx(() => { for (const k of keys) db.run("INSERT INTO ledger (key, account, phase, changed_at, verified_at, updated_at, how, addr) VALUES (?,'root','verified',?,?,?,?,?)", k, at, at, at, `${at}|random`, `${at}|10.95.0.1`); });
  const count = async () => { const v = await P.policyRows('os', { _loaded: { rows: keys.map((key, i) => ({ key, kind: 'vm-linux', family: 'linux', name: `page${i}`, ip: '', corp: 'vcp', corpName: 'vcp', channel: 'guest', exec: 'local', twin: null })), vcenters: [{ id: 'vcp', name: 'vcp' }], vcState: null } }); return [v.total.total, v.total.ok, v.total.rejected]; };
  const all = db.all; let pages = 0;
  try {
    assert.deepEqual(await count(), [N, N, 0]); for (const [i, why] of [[N - 1, null], [2_500, '']]) db.run('INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,?,?,NULL,?)', keys[i], 'root', at, why); assert.deepEqual(await count(), [N, N - 2, 2], '뒤쪽에 있는 줄의 표지도 읽는다(까닭이 빈 것은 거부다)');
    // 표지는 그 줄과 같은 때에 읽는다 — 첫 쪽을 읽은 뒤에 새 값으로 검증된 서버를 그 응답에서 ‘거부됨’ 이라 하지 않는다
    db.all = (sql, ...x) => { if (/FROM ledger WHERE rowid > \?/.test(sql) && (pages += 1) === 2) db.run('DELETE FROM ledger_stale WHERE key = ?', keys[N - 1]); return all.call(db, sql, ...x); };
    assert.deepEqual(await count(), [N, N - 1, 1]); assert.equal(pages >= 3, true, '전제 — 여러 쪽이다');
  } finally { db.all = all; db.run("DELETE FROM ledger WHERE key LIKE 'vm:vcp:page%'"); db.run("DELETE FROM ledger_stale WHERE key LIKE 'vm:vcp:page%'"); }
});

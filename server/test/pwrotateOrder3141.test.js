import './_isolateConfig.js';
/**
 * pwrotateOrder3141.test.js — v3.141(7차 반증 7B): 원장의 값을 후보의 **어느 자리**에 넣는가 · '같은 서버의 다른 등록에서 바뀜' 표지가 틀린 말이 됐을 때 푸는 길.
 *   자리가 틀리면 맞는 후보에 닿기 전에 시도 상한이 차고, 먼저 점검한 10대가 그렇게 끝나면 그 법인의 점검이 멈춘다(배포판에서 첫 점검에 통과하던 서버가 1 ~ 2시간 뒤에 통과했다).
 *   ① 이 포탈이 바꿔 넣은 값 · 이번 후보에도 있는 값 → 맨 앞 ② 사람이 적었던 값인데 이번 후보에 없다 → 후보 뒤 ③ 표지가 있는 값 → 후보에 있으면 사람이 적은 그 자리, 없으면 맨 뒤.
 *   표지의 근거가 다른 줄의 **로그인**뿐이면 사람이 누른 재검증이 그 값을 한 번 넣는다(통하면 표지를 거두고, 거부되면 '확인 필요').
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('order', { source: 'live' }); const { L, R, C, db } = B; const { outdate } = await import('../src/pwrotate/stale.js'); const { sealAlways } = await import('../src/pwrotate/vault.js');
after(() => { try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset());

const OLD = 'Ops-Old-0001!'; const HUMAN = 'Ops-Human-0002!'; const HUMAN_SEALED = sealAlways(HUMAN); const [A, NEW, X, Y] = C;   // 번호 1 · 2 · 3 · 4 — 그 밖의 값은 '?' 로 남는다
let n = 0; let turn = 0;
/** 한 서버의 두 줄(VM · 등록된 물리 서버 — 이름까지 같다). 로그인 계정 app 으로 들어가 sudo 로 root 를 바꾼다. */
function pair(o = {}) {
  n += 1; const name = `ord${n}`; const ip = `10.97.4.${n}`; const seat = (x) => ({ host: ip, vcUuid: '', vcAddr: '', vmUuid: '', ...x });
  const vm = B.lin(name, { ip, reg: `vm:vc1:${name}`, seat: seat({ vcUuid: 'U-vc1', vcAddr: 'vc1.test', vmUuid: `I-${n}`, spot: `v\ni-${n}` }) });
  const bm = { ...B.lin(name, { ip }), key: `bm:${name}`, reg: `bm:${name}`, kind: 'bm-linux', channel: 'ssh', port: 22, seat: seat({ spot: `p\n${ip}\n22` }) }; delete bm.moref;
  const twin = (r) => ({ key: r.key, name: r.name, hostName: r.hostName }); vm.twin = twin(bm); bm.twin = twin(vm);
  const sv = { acc: { app: OLD, root: 'Root-Start-0000!' }, sudo: 'ok', log: [], ...o }; B.put(vm, sv); return { vm, bm, sv };
}
const names = (sv) => { const out = sv.log.filter((x) => /^(ssh|guest):app\//.test(x)).map((x) => x.split('/')[1]); sv.log.length = 0; return out; };
const ROOT = { accounts: { linuxLogin: ['app'], root: true, loginSelf: false } }; const BOTH = { accounts: { linuxLogin: ['app'], root: true, loginSelf: true } };
const close = (id) => R.closeOp(id, {}, { user: { username: 'alice', role: 'super_admin' } }); const later = () => B.age(2 * B.HOUR);
const make = async (row, o) => { turn += 1; const id = (await B.mk(`회차 ${turn}`, [row], o)).id; await B.precheck(id); return id; };
/** 한 회차를 끝까지 — 바뀌었다는 전제를 확인하고 닫지 않은 채 돌려준다. */
const round = async (row, o) => { const id = await make(row, o); assert.deepEqual(B.pre(id, row.key), ['pending', ''], `전제 — ${row.key} 의 점검이 통했다`); assert.equal((await B.plan(id)).ok, true); await B.wave(id); assert.deepEqual(B.st(id, row.key), ['changed', ''], `전제 — ${row.key} 를 바꿨다`); later(); return id; };
/** 다음 회차의 점검 하나 → [서버가 받은 app 의 값들의 번호, 점검의 사유('' = 통과)]. */
const first = async (row, sv, candidates, o = ROOT) => { sv.log.length = 0; const id = await make(row, { ...o, candidates }); const out = [names(sv), B.pre(id, row.key)[1]]; await close(id); later(); return out; };
const mark = (key, a = 'app') => { const r = db.get('SELECT why, login FROM ledger_stale WHERE key = ? AND account = ?', key, a); return r ? { why: r.why, login: r.login == null ? null : 1 } : null; };   // login = 그 로그인을 안 때 — 있는지만 본다
const book = async (key, a = 'app') => (await L.currentValue(key, a)).value; const LOGIN = { why: 'elsewhere', login: 1 }; const CHANGED = { why: 'elsewhere', login: null };

test('로그인에만 쓴 값이 이번 후보에 없으면 후보를 다 넣은 뒤에 넣는다 — 바꾸려다 만 계정이어도(계획만 하고 닫은 회차 · 서버가 거절한 회차)', async () => {
  for (const way of ['바꾼 적 없음', '계획만 하고 닫음', '서버가 거절함']) {
    const { bm, sv } = pair(); const from = [OLD, Y];
    if (way === '계획만 하고 닫음') { const id = await make(bm, { ...BOTH, candidates: from }); assert.equal((await B.plan(id)).ok, true); await close(id); later(); }
    if (way === '서버가 거절함') { sv.change = ({ account }) => (account === 'app' ? 'policy' : 'ok'); const id = await make(bm, { ...BOTH, candidates: from }); await B.plan(id); await B.wave(id); assert.equal(sv.acc.app, OLD, '전제 — app 은 그대로다'); await close(id); later(); } else await close(await round(bm, { ...ROOT, candidates: from }));
    assert.equal(await book(bm.key), OLD, `전제 — 들어간 값이 원장에 남았다(${way})`); sv.change = 'ok';
    sv.acc.app = NEW; assert.deepEqual(await first(bm, sv, [A, NEW]), [['1', '2'], ''], `${way} — 상한 2 안에서 맞는 후보에 닿는다`);
    assert.deepEqual(await first(bm, sv, [X, OLD, Y]), [['?', '3'], 'budget'], '이번 후보에도 적었으면 지난번에 통한 값이라 맨 앞이다');
  }
});

test('포탈이 바꿔 넣은 값과 결과를 모르는 변경의 이전 값은 후보에 없어도 맨 앞이다 — 그 뒤 다른 값으로 자리를 바꿨으면 사람이 적었던 값이다', async () => {
  const one = pair(); await close(await round(one.bm, { ...BOTH, candidates: [OLD, Y] })); assert.deepEqual(await first(one.bm, one.sv, [A, X]), [['?'], ''], '난수로 바꾼 계정');
  // 결과를 확인하지 못한 변경 — '확인 필요' 로 적으며 로그인에 쓴 값을 원장에 올린다(배포판도 적던 값이다)
  const { bm, sv } = pair({ change: 'lost-same' }); const id = await make(bm, { accounts: { linuxLogin: ['app'], root: false, loginSelf: true }, candidates: [OLD, Y] }); await B.plan(id); await B.wave(id); assert.equal(B.st(id, bm.key)[0], 'check', '전제 — 확인 필요'); await R.resolveUnchanged(id, bm.key); await close(id); later(); sv.change = 'ok';
  assert.deepEqual([await book(bm.key), B.led(bm.key, 'app').changed_at], [OLD, null], '전제 — 바뀌지 않았고 로그인에 쓴 값이 원장에 있다');
  assert.deepEqual(await first(bm, sv, [A, X]), [['?'], '']);
  sv.acc.app = HUMAN; await close(await round(bm, { ...ROOT, candidates: [HUMAN, Y] })); assert.equal(await book(bm.key), HUMAN, '전제 — 자리를 바꿨다'); sv.acc.app = NEW; assert.deepEqual(await first(bm, sv, [A, NEW]), [['1', '2'], '']);
});

test('다른 등록에서 바뀐 뒤 사람이 되돌린 값 — 이번 후보에 적었으면 사람이 적은 그 자리에서 넣는다(첫 후보면 첫째 · 둘째면 둘째) · 적지 않았으면 맨 뒤', async () => {
  const made = async () => { const p = pair(); await close(await round(p.vm, { ...ROOT, candidates: [OLD, Y] })); await close(await round(p.bm, { ...BOTH, candidates: [OLD, Y] })); assert.deepEqual([mark(p.vm.key), await book(p.vm.key)], [CHANGED, OLD], '전제 — VM 줄이 아는 값은 등록 줄이 바꿨다'); p.sv.acc.app = OLD; return p; };
  for (const [cands, want, why] of [[[OLD, A, NEW], [['?'], ''], '첫 후보'], [[A, OLD, NEW], [['1', '?'], ''], '둘째 후보 — 앞당기지도 미루지도 않는다'], [[A, NEW, OLD], [['1', '2'], 'budget'], '셋째 후보'], [[A, NEW], [['1', '2'], 'budget'], '적지 않음']]) { const p = await made(); assert.deepEqual(await first(p.vm, p.sv, cands), want, why); }
});

test('root — 표지가 있는 값을 사람이 후보에 적었어도 맨 앞으로 오거나 상한 밖으로 나가지 않는다', async () => {
  const p = pair(); await close(await round(p.vm, { ...ROOT, candidates: [OLD, Y] })); const was = await book(p.vm.key, 'root'); await close(await round(p.bm, { ...ROOT, candidates: [OLD, Y] })); assert.deepEqual(mark(p.vm.key, 'root'), CHANGED, '전제');
  p.sv.sudo = 'not-allowed'; p.sv.log.length = 0; const id = await make(p.vm, { ...ROOT, candidates: [OLD, NEW, was, X] }); assert.deepEqual(p.sv.log.filter((x) => x.includes('su root/')).map((x) => x.split('/')[1]), ['?', '2'], 'OLD · NEW 까지 — 상한 2 · 옛 값은 셋째 자리에서 기다린다'); await close(id);
});

test('다른 줄의 로그인만 보고 단 표지 — 사람이 누른 재검증이 그 값을 한 번 넣는다: 되돌려 놓았으면 표지가 걷히고 · 아니면 확인 필요 · 자동 재검증은 보내지 않는다', async () => {
  const made = async () => { const p = pair(); const q1 = await round(p.bm, { ...BOTH, candidates: [OLD, Y] }); const mine = p.sv.acc.app; p.sv.acc.app = HUMAN; await close(await round(p.vm, { ...ROOT, candidates: [HUMAN, Y] })); assert.deepEqual([mark(p.bm.key), mark(p.bm.key, 'root')], [LOGIN, CHANGED], '전제 — app 은 로그인이 · root 는 바꾼 것이 근거다'); p.sv.log.length = 0; return { ...p, q1, mine }; };
  let p = await made(); p.sv.acc.app = p.mine; await B.verify(p.q1, { re: true, auto: true }); assert.deepEqual([names(p.sv), mark(p.bm.key)], [[], LOGIN], '자동 재검증은 어느 표지든 보내지 않는다'); assert.match(B.row(p.q1, p.bm.key).detail, /^재검증하지 못함\(같은 서버의 다른 등록이나 통로에서 다른 비밀번호가 확인됨\)/, '두 계정 모두 그 까닭이다(거부된 값이라고 하지 않는다)');
  await B.verify(p.q1, { re: true }); assert.deepEqual([names(p.sv), mark(p.bm.key), mark(p.bm.key, 'root'), B.st(p.q1, p.bm.key)], [['?'], null, CHANGED, ['changed', '']], '통했다 — app 의 표지만 걷힌다(root 는 이 포탈이 바꿨으므로 보내지 않는다)'); assert.match(B.row(p.q1, p.bm.key).detail, /재검증 안 함\(root\)/);
  p = await made(); await B.verify(p.q1, { re: true }); assert.deepEqual([names(p.sv), B.st(p.q1, p.bm.key), mark(p.bm.key)], [['?'], ['check', 'verify-reject'], LOGIN], '되돌리지 않았다 — 확인 필요');
  later(); p.sv.acc.app = p.mine; await B.verify(p.q1); assert.deepEqual([names(p.sv), B.st(p.q1, p.bm.key), mark(p.bm.key)], [['?'], ['changed', ''], null], '시도 창이 지난 뒤 서버를 맞춰 놓고 다시 누르면 풀린다');
});

test('시도 횟수 — 방금 상한을 넘겨 거부된 계정은 사람이 누른 재검증도 시도 창을 기다린다(로그인만 근거인 표지여도) · 자동 재검증은 보내지 않을 계정이라 세지 않는다', async () => {
  const p = pair(); const q1 = await round(p.bm, { ...BOTH, candidates: [OLD, Y] }); p.sv.acc.app = HUMAN; await close(await round(p.vm, { ...ROOT, candidates: [HUMAN, Y] })); assert.deepEqual(mark(p.bm.key), LOGIN, '전제'); const { fingerprint } = L; const fp = await fingerprint('Wrong-0000!');
  for (let i = 0; i < 3; i += 1) db.run('INSERT INTO attempts (ts, key, account, fp, result, op_id) VALUES (?,?,?,?,?,?)', Date.now() - i, p.bm.key, 'app', fp, 'reject', 'x');
  p.sv.log.length = 0; await assert.rejects(() => B.verify(q1, { re: true }), (e) => e.status === 400 && /시도 창/.test(e.message)); await B.verify(q1, { re: true, auto: true }); assert.deepEqual(names(p.sv), []); assert.match(B.row(q1, p.bm.key).detail, /다른 비밀번호가 확인/, '자동은 까닭을 적고 끝낸다'); assert.notEqual(B.row(q1, p.bm.key).re_at, null);
});

test('계정 하나만 바뀐 서버 — 다른 줄의 로그인만 근거인 표지면 사람이 누른 재검증에 든다 · 거부되면 메모로 말한다 · 이 포탈이 바꾼 것이 근거면 볼 것이 없다', async () => {
  const p = pair({ change: ({ account }) => (account === 'app' ? 'policy' : 'ok'), hash: true }); const id = await make(p.bm, { ...BOTH, candidates: [OLD, Y] }); await B.plan(id); await B.wave(id); later();
  assert.deepEqual([B.st(id, p.bm.key), p.sv.acc.app, p.sv.acc.root === 'Root-Start-0000!'], [['failed', 'policy-reject'], OLD, false], '전제 — root 만 바뀌었다'); const stamp = (login) => { db.run('DELETE FROM ledger_stale'); db.tx(() => outdate(db, p.bm.key, 'root', HUMAN_SEALED, { sure: true, login })); };
  stamp(false); assert.deepEqual(mark(p.bm.key, 'root'), CHANGED, '전제'); await assert.rejects(() => B.verify(id, { re: true }), (e) => e.status === 400 && /재검증할 서버가 없습니다/.test(e.message));
  stamp(true); assert.deepEqual(mark(p.bm.key, 'root'), LOGIN, '전제'); await B.verify(id, { re: true }); assert.equal(mark(p.bm.key, 'root'), null, '통했다'); assert.match(B.row(id, p.bm.key).detail, /재검증 통과/);
  stamp(true); p.sv.acc.root = HUMAN; await B.verify(id, { re: true }); assert.match(B.row(id, p.bm.key).detail, /재검증 거부\(root\)/); assert.deepEqual(mark(p.bm.key, 'root'), LOGIN);
});

test('계정 하나만 바뀐 서버 — 로그인만 근거인 표지도 한 번 거부된 뒤에는 재검증을 다시 눌러도 그 값을 보내지 않는다: 되돌린 판이 적은 거부도 · 그 뒤에 다른 로그인을 또 봐도 같고, 다른 줄이 같은 값으로 들어가면 풀린다', async () => {
  const p = pair({ change: ({ account }) => (account === 'app' ? 'policy' : 'ok'), hash: true }); const id = await make(p.bm, { ...BOTH, candidates: [OLD, Y] }); await B.plan(id); await B.wave(id); later(); const mine = p.sv.acc.root; assert.deepEqual(B.st(id, p.bm.key), ['failed', 'policy-reject'], '전제 — root 만 바뀌었다');
  const saw = (value) => db.tx(() => outdate(db, p.bm.key, 'root', sealAlways(value), { sure: true, login: true })); const again = async () => { p.sv.log.length = 0; const said = await B.verify(id, { re: true }).then(() => '보냄', (e) => (e.status === 400 ? e.message : String(e))); const sent = p.sv.log.filter((x) => /root/.test(x)).length; later(); return [said.slice(0, 13), sent]; };
  p.sv.acc.root = HUMAN; saw(HUMAN); later(); saw(HUMAN); assert.deepEqual(await again(), ['보냄', 1], '되돌려 놓았는지 한 번 넣어 본다(로그인을 두 번 봤어도)'); assert.match(B.row(id, p.bm.key).detail, /재검증 거부\(root\)/); assert.deepEqual(mark(p.bm.key, 'root'), LOGIN);
  const NO = ['재검증할 서버가 없습니다', 0]; assert.deepEqual([await again(), await again()], [NO, NO], '거부된 값이다 — 시도 창이 지나도 다시 넣지 않는다'); saw(HUMAN); assert.deepEqual(await again(), NO, '다른 로그인을 또 본 것은 거부를 지우지 않는다');
  p.sv.acc.root = mine; saw(mine); assert.equal(mark(p.bm.key, 'root'), null, '다른 줄이 원장의 값으로 들어갔다'); assert.deepEqual(await again(), ['보냄', 1]); assert.match(B.row(id, p.bm.key).detail, /재검증 통과/);
  saw(HUMAN); db.run('UPDATE ledger_stale SET ts = ? WHERE key = ? AND account = ?', Date.now() + 5, p.bm.key, 'root'); assert.deepEqual(await again(), NO, '되돌린 판(v3.140.0)은 거부를 이 글로 적는다 — 그 칸을 모른다');
});

test('‘다른 등록에서 바뀜’ 의 안내 글이 시키는 길 — 다른 줄이 바꾼 것이든 로그인한 것이든 이 줄을 새 회차에 넣어 그 계정을 다시 바꾸면 표시가 사라진다 · 재검증은 권하지 않는다(다른 줄이 바꾼 것이면 되돌려 놓아도 보내지 않는다)', async () => {
  const { ELSE_HELP } = await import('../../web/src/views/tools/pwrotate/pwText.js'); assert.match(ELSE_HELP, /이 줄을 새 회차에 넣어 이 계정을 다시 바꾸면 이 표시가 사라집니다/); assert.doesNotMatch(ELSE_HELP, /재검증/);
  for (const changed of [true, false]) {
    const p = pair(); const q1 = await round(p.bm, { ...BOTH, candidates: [OLD, Y] }); const mine = p.sv.acc.app; if (!changed) p.sv.acc.app = HUMAN;
    await close(await round(p.vm, { ...(changed ? BOTH : ROOT), candidates: [changed ? mine : HUMAN, Y] })); assert.deepEqual(mark(p.bm.key), changed ? CHANGED : LOGIN, '전제'); p.sv.acc.app = mine; p.sv.log.length = 0;
    if (changed) { await B.verify(q1, { re: true }); assert.deepEqual([names(p.sv), mark(p.bm.key)], [[], CHANGED], '되돌려 놓은 뒤의 재검증 — 보내지 않으므로 표지도 그대로다'); }
    await close(q1); await close(await round(p.bm, { ...BOTH, candidates: [mine] })); assert.deepEqual([mark(p.bm.key), mark(p.bm.key, 'root')], [null, null], changed ? '다른 줄이 바꿨다' : '다른 줄이 로그인했다');
  }
});

test('표지가 달린 뒤에 그 값이 통했으면 표지가 없는 것과 같다 — 그 뒤에 또 다른 값으로 로그인되면 다시 옛 값이다', async () => {
  const p = pair(); const q1 = await round(p.bm, { ...BOTH, candidates: [OLD, Y] }); const mine = p.sv.acc.app; p.sv.acc.app = HUMAN; await close(await round(p.vm, { ...ROOT, candidates: [HUMAN, Y] })); await close(q1); p.sv.acc.app = mine;
  assert.deepEqual(await first(p.bm, p.sv, [A, mine, X]), [['1', '?'], ''], '사람이 적은 자리에서 통했다'); assert.deepEqual(mark(p.bm.key), LOGIN, '전제 — 점검만으로는 표지를 거두지 않는다');
  assert.deepEqual(await first(p.bm, p.sv, [X, Y]), [['?'], ''], '다음 점검은 후보에 적지 않아도 맨 앞이다');
  p.sv.acc.app = HUMAN; db.tx(() => outdate(db, p.bm.key, 'app', HUMAN_SEALED, { sure: true, login: true })); assert.deepEqual(mark(p.bm.key), LOGIN); assert.deepEqual(await first(p.bm, p.sv, [NEW, C[4], HUMAN]), [['2', '5'], 'budget'], '다시 맨 뒤다');
});

test('근거 — 이 포탈이 바꾼 것을 알면 로그인의 표지를 갈아 끼우고, 로그인은 바꾼 것의 표지를 약하게 만들지 않는다 · 거부 표지 위에도 얹지 않는다', async () => {
  const p = pair(); await close(await round(p.bm, { ...BOTH, candidates: [OLD, Y] })); const at = (login) => { db.tx(() => outdate(db, p.bm.key, 'app', HUMAN_SEALED, { sure: true, login })); return [mark(p.bm.key), db.all("SELECT event FROM ledger_hist WHERE key = ? AND account = 'app' AND event = 'cur-elsewhere'", p.bm.key).length]; };
  const at0 = (o) => [...L.elsewhereIn(db, p.bm.key, o).keys()];
  assert.deepEqual(at(true), [LOGIN, 1]); assert.deepEqual([at0(), at0({ changed: true })], [['app'], []]); assert.deepEqual(at(false), [CHANGED, 1], '더 센 근거 · 이력은 한 번'); assert.deepEqual(at(true), [CHANGED, 1], '약해지지 않는다'); assert.deepEqual([at0(), at0({ changed: true })], [['app'], ['app']]);
  db.run('DELETE FROM ledger_stale'); await L.markStale(null, p.bm.key, 'app'); assert.deepEqual(at(true)[0], { why: null, login: null }, '이미 거부된 값이다');
});

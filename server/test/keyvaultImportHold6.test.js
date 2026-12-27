// 키볼트 단계 3 — 마지막 좁은 반증이 찾은 것: 사이에 사람이 고친 것(미리보기 → 적용의 허용 기능 · 시험하는 사이의 이름과 전용 계정)과 밀린 저장의 ‘누가’. 설계 docs/design/key-vault/README.md §12.5.
//   재는 것은 글자가 아니라 가짜 장비가 받은 로그인과 저장소에 남은 값이다(도구는 _keyvaultImportKit.js).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const { A, APPLY, BM, H, OPS, PLAN, REFS, TG, V, addrKey, apply, approve, at, csv, mk, own, quiet, raw, reset, rowOf, run } = await import('./_keyvaultImportKit.js');
const ST = await import('../src/sshaccess/state.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const SVC = await import('../src/sshaccess/service.js'); const { openRawDb } = await import('./_rawDb.js'); const KDB = await import('../src/keyvault/db.js');
const ref = (n) => `bm:${raw(n).id}`; const ALL = ['bm-usage', 'bm-storage', 'server-info', 'server-cmd'];
const clean = () => { reset(); for (const o of ['linux', 'windows', 'all']) ST.setAssign('vcA', o, null); H.seen.length = 0; H.hook = null; H.ok = () => true; };
const save = async (n, input, by = 'own2') => { V.invalidate(); const t = await V.buildTarget(ref(n)); const r = await TG.saveTargetAccount({ ref: ref(n), rev: t.rev, expectAddr: t.expectAddr, input, verify: false, by }); assert.equal(r.ok, true, r.reason); };
const dom = (n, feats = '') => `폴란드,bm-windows,target,${n},,domain,svc,CORP,Dom#1,,,,${feats ? `"${feats}"` : ''},`; const bare = (n, feats = '') => `폴란드,bm-linux,target,${n},,password,root,,New#1,,,,${feats ? `"${feats}"` : ''},`;
const plan = (buf, options) => PLAN.planImport({ buf, fileName: 'a.csv', options, ack: [] }); const put = (buf, options, planSig, ack = []) => APPLY.applyImport({ buf, fileName: 'a.csv', options, ack, planSig, by: 'own' }); const now = (n) => [raw(n).password, raw(n).ownFeatures ?? null];

test('미리보기 뒤 사람이 허용 기능을 고쳤으면 적용하지 않는다 — 파일이 기능을 정했어도(사람이 끈 ‘서버 명령 실행’ 이 말없이 되살아났다). 바로 저장하는 행도, 기다리는 행도', () => quiet(async () => {
  for (const how of ['바로', '기본값', '도메인']) {
    clean(); const domain = how === '도메인'; const id = domain ? { auth: 'domain', username: 'svc', domain: 'CORP' } : { auth: 'password', username: 'root' }; for (const n of domain ? ['w1', 'w2'] : ['w2']) mk(n, domain ? { os: 'windows', username: 'Administrator', password: 'Old#0' } : { password: 'Old#0' });
    await save('w2', { ...id, password: 'Old#1', features: ['bm-usage', 'server-cmd'] }); const file = domain ? csv(dom('w1'), dom('w2', 'bm-usage;server-cmd')) : csv(bare('w2', how === '바로' ? 'bm-usage;server-cmd' : '')); const options = { overwrite: true, shared: true, ...(how === '기본값' ? { features: ['bm-usage', 'server-cmd'] } : {}) };
    const p = await plan(file, options); assert.equal(p.ok, true, p.reason); assert.doesNotMatch(p.rows.map((r) => r.reason).join(), /허용 기능도/, '같은 기능이면 바뀐다고 하지 않는다'); await save('w2', { ...id, features: ['bm-usage'] });
    const r = await put(file, options, p.planSig); assert.deepEqual([r.ok, r.code, now('w2')], [false, 'moved', ['Old#1', ['bm-usage']]], `${how}: ${JSON.stringify(r)}`);
    const p2 = await plan(file, options); assert.match(p2.rows.at(-1).reason, /허용 기능도 바꿉니다\(사용률 → 사용률 · .*명령.*\)/, '다시 읽은 미리보기는 기능이 바뀐다고 말한다'); assert.equal((await put(file, options, p2.planSig)).ok, true);
  }
}));

test('기다리는 동안 사람이 파일과 똑같은 기능으로 고친 행은 저장한다 — 되돌릴 것이 없다. 전부를 적은 것과 나누지 않은 것은 같다', () => quiet(async () => {
  for (const [was, file, then, want] of [[['server-cmd'], 'bm-usage;server-cmd', ['bm-usage', 'server-cmd'], ['bm-usage', 'server-cmd']], [['server-cmd'], ALL.join(';'), null, null], [['server-cmd'], ALL.join(';'), ['bm-usage'], 'left']]) {
    clean(); for (const n of ['w1', 'w2']) mk(n, { os: 'windows', username: 'Administrator', password: 'Old#0' }); const id = { auth: 'domain', username: 'svc', domain: 'CORP' }; await save('w2', { ...id, password: 'Old#1', features: was }); assert.equal((await apply(csv(dom('w1'), dom('w2', file)))).held, 2);
    await save('w2', { ...id, features: then }); const j = await run(); assert.deepEqual([j.ok, now('w2')], want === 'left' ? [1, ['Old#1', then]] : [2, ['Dom#1', want]], JSON.stringify([was, file, then, j]));
  }
}));

test('저장소가 잠긴 동안 지운 계정은 나중에 적혀도 지운 사람의 일로 남는다 — 그것을 함께 적은 다른 사람의 일이 되지 않는다(화면 · 가져오기). 저장하지 못한 사람의 이름도 남지 않는다', () => quiet(async () => {
  const log = () => { const m = new Map(BM.listBmServersRaw().map((s) => [`bm:${s.id}`, s.name])); return A.vaultHistory({ limit: 6 }).filter((x) => m.has(x.target)).map((x) => `${m.get(x.target)}·${x.event}·${x.by}`); };
  for (const how of ['화면', '가져오기']) {
    clean(); mk('a1', { password: 'Own#A1' }); mk('b1', { password: 'Own#B1' }); V.invalidate(); const t = await V.buildTarget(ref('a1')); const lk = openRawDb(at('keyvault.db')); lk.exec('BEGIN IMMEDIATE');
    try { assert.equal((await TG.removeTargetAccount({ ref: ref('a1'), rev: t.rev, expectAddr: t.expectAddr, by: 'park' })).ok, true); if (how === '화면') { V.invalidate(); const c = await V.buildTarget(ref('a1')); assert.equal((await TG.saveTargetAccount({ ref: ref('a1'), rev: c.rev, expectAddr: c.expectAddr, input: { auth: 'password', username: 'root', password: 'Own#A2' }, verify: false, by: 'lee' })).ok, false, '잠긴 저장소에 새 비밀번호를 넣지 않는다'); } } finally { lk.exec('ROLLBACK'); lk.close(); }
    if (how === '화면') await save('b1', { auth: 'password', username: 'root', password: 'Own#B2' }, 'kim'); else assert.equal((await apply(csv(own('b1', 'root', 'Own#B2')), { by: 'kim' })).ok, true);
    assert.deepEqual(log().slice(0, 2).sort(), ['a1·cleared·park', 'b1·changed·kim']); assert.ok(!log().join().includes('lee'));
  }
}));

const screen = async (f, o) => { const d = await f({ ...o, dryRun: true, by: 'own2' }); return f({ ...o, by: 'own2', ...(d.code === 'need-verify' ? { verifyServerId: d.candidates[0].id } : {}) }); };
test('여러 대에 걸리는 계정(묶음 · 구분 전체)도 같다 — 사람이 끈 ‘서버 명령 실행’ 을 미리보기는 말하고, 그 뒤에 껐으면 적용도 접속 시험도 덮지 않는다', () => quiet(async () => {
  const BOTH = ['bm-usage', 'server-cmd']; const cred = { auth: 'password', username: 'svc', password: 'All#1', features: BOTH }; const WIDEN = /허용 기능도 바꿉니다\(사용률 → 사용률 · 명령 실행\)/;
  for (const scope of ['group', 'all']) {
    const group = scope === 'group'; const at0 = group ? { corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: '' } : {}; let id = '';
    const begin = async () => { clean(); for (const n of ['s1', 's2']) { mk(n, { username: '' }); approve(n); } const r = await screen(group ? TG.saveGroupAccount : OPS.saveKindAccount, group ? { ...at0, input: cred } : { input: { corp: 'dca', kind: 'bm-linux', ...cred } }); assert.equal(r.ok, true, r.reason); id = r.account.id; };
    const seen = () => { const a = group ? KS.accountById(id) : A.acctById(id); return [a.password, a.features]; };
    const narrow = async () => { const r = await screen(group ? TG.saveGroupAccount : OPS.saveKindAccount, group ? { ...at0, acct: id, input: { ...cred, password: undefined, features: ['bm-usage'] } } : { input: { corp: 'dca', kind: 'bm-linux', id, updatedAt: A.acctById(id).updatedAt, auth: 'password', username: 'svc', features: ['bm-usage'] } }); assert.equal(r.ok, true, r.reason); V.invalidate(); };
    const file = (f) => csv(`폴란드,bm-linux,${scope},,${group ? 'vCenter A' : ''},password,svc,,New#1,,,,${f},`); const options = { overwrite: true, shared: true };
    await begin(); let p = await plan(file('"bm-usage;server-cmd"'), options); assert.equal(p.rows[0].verdict, 'confirm', p.rows[0].reason); assert.doesNotMatch(p.rows[0].reason, /허용 기능도/, '같은 기능'); await narrow();
    let r = await put(file('"bm-usage;server-cmd"'), options, p.planSig, [p.rows[0].line]); assert.deepEqual([r.ok, r.code, seen()], [false, 'moved', ['All#1', ['bm-usage']]], `${scope} · 미리보기 뒤: ${JSON.stringify(r)}`);
    p = await plan(file('"bm-usage;server-cmd"'), options); assert.match(p.rows[0].reason, WIDEN, `${scope} · 다시 읽은 미리보기`); assert.doesNotMatch((await plan(file(''), options)).rows[0].reason, /허용 기능도/, '기능을 적지 않은 행은 있던 것을 잇는다');
    await begin(); r = await apply(file('"bm-usage;server-cmd"')); assert.deepEqual([r.ok, r.held], [true, 1], r.reason); await narrow(); let j = await run(); assert.deepEqual([j.ok, seen()], [0, ['All#1', ['bm-usage']]], `${scope} · 기다리는 동안: ${JSON.stringify(j)}`); assert.match(j.results[0].reason, group ? /\(허용 기능만 고쳤어도 같습니다\) — 덮지 않았습니다/ : /\(허용 기능이나 메모만 고쳤어도 같습니다\) — 덮지 않았습니다/);
    await begin(); assert.equal((await apply(file('bm-usage'))).held, 1); j = await run(); assert.deepEqual([j.ok, seen()], [1, ['New#1', ['bm-usage']]], `${scope} · 아무도 고치지 않았다: ${JSON.stringify(j)}`);
    if (group) { const stub = { features: ['bm-usage', 'next-ver'] }; assert.match(PLAN.featNote({ family: 'bm', scope, g: stub, input: { features: ['bm-usage'] } }).join(), /허용 기능도 바꿉니다\(사용률 · 모르는 기능 1개 → 사용률\)/, '이 판이 모르는 기능도 빠지는 것을 말한다'); }
    if (group) { KS.saveAccount({ id, features: null }, { by: 'own2' }); V.invalidate(); const was = KS.accountById(id).features; p = await plan(file('"bm-usage;bm-storage;server-info"'), options); assert.doesNotMatch(p.rows[0].reason, /허용 기능도/, `기능을 정하지 않은 옛 공통 계정(${JSON.stringify(was)})은 ‘직접 켜야 하는 것’ 만 빠진 것과 같다`); p = await plan(file(`"${ALL.join(';')}"`), options); assert.match(p.rows[0].reason, /허용 기능도 바꿉니다\(.+ → 모든 기능\)/); }
  }
}));

test('대상 전용 계정은 정하지 않은 것 · 빈 목록 · 전부를 적은 것이 모두 ‘모든 기능’ 이다 — 여러 대에 걸리는 계정과 뜻이 다르다', () => {
  const say = (scope, was, next) => PLAN.featNote({ family: 'bm', scope, x: { features: was }, g: { features: was }, input: { features: next } }).join();
  for (const was of [null, [], ALL]) { for (const next of [null, ALL]) assert.equal(say('target', was, next), '', JSON.stringify([was, next])); assert.equal(say('target', was, ['bm-usage']), '허용 기능도 바꿉니다(모든 기능 → 사용률)'); assert.equal(say('target', ['bm-usage'], was), '허용 기능도 바꿉니다(사용률 → 모든 기능)'); }
  assert.match(say('group', null, ALL), /명령 실행|모든 기능\)$/); assert.equal(say('group', [], ['bm-usage']), '허용 기능도 바꿉니다(없음 → 사용률)'); assert.equal(say('group', ALL, null), '', '적지 않은 행은 있던 것을 잇는다');
});
test('여러 대에 걸리는 계정 — 저장하지 않은 것을 저장했다고 하지 않는다(비밀번호가 같은 행을 기다리는 동안 사람이 기능을 고침) · 저장까지 마친 대기는 기능이 있어도 알아본다 · 모두 끈 계정(빈 목록)은 ‘모든 기능’ 이 아니다', () => quiet(async () => {
  const file = (scope, pw, f) => csv(`폴란드,bm-linux,${scope},,${scope === 'group' ? 'vCenter A' : ''},password,svc,,${pw},,,,"${f.join(';')}",`); const options = { overwrite: true, shared: true }; const BOTH = ['bm-usage', 'server-cmd']; const cred = { auth: 'password', username: 'svc', password: 'All#1' };
  for (const scope of ['group', 'all']) {
    let id = ''; const at0 = { corp: 'dca', kind: 'bm-linux' }; const of = () => (scope === 'group' ? KS.accountById(id) : A.acctById(id)); const seen = () => [of().password, of().features];
    const begin = async (features) => { clean(); for (const n of ['s1', 's2']) { mk(n, { username: '' }); approve(n); } const r = await (scope === 'group' ? screen(TG.saveGroupAccount, { ...at0, groupId: 'vcA', acct: '', input: { ...cred, features } }) : screen(OPS.saveKindAccount, { input: { ...at0, ...cred, features } })); assert.equal(r.ok, true, r.reason); id = r.account.id; H.seen.length = 0; };
    const set = async (features) => { const r = scope === 'group' ? KS.saveAccount({ id, features }, { by: 'own2' }) : await screen(OPS.saveKindAccount, { input: { ...at0, id, updatedAt: of().updatedAt, auth: 'password', username: 'svc', features } }); assert.equal(r.ok, true, r.reason); V.invalidate(); };
    for (const [cur, want, then] of [[BOTH, BOTH, ['bm-usage']], [['bm-usage'], BOTH, ['bm-usage', 'bm-storage']]]) {
      await begin(cur); const r = await apply(file(scope, 'All#1', want)); assert.deepEqual([r.ok, r.held], [true, 1], r.reason); await set(then); const j = await run(); assert.deepEqual([j.ok, seen(), H.seen.length], [0, ['All#1', then], 0], `${scope} ${JSON.stringify(j)}`); assert.match(j.results[0].reason, /계정이 바뀌었습니다.+덮지 않았습니다/); assert.equal(A.listHolds().length, 1);
    }
    await begin(['bm-usage']); assert.equal((await apply(file(scope, 'New#1', BOTH))).held, 1); const db = KDB.openVaultDb().db; for (const op of ['UPDATE', 'DELETE']) db.conn.exec(`CREATE TEMP TRIGGER keep_${op} BEFORE ${op} ON main.kv_hold BEGIN SELECT RAISE(ABORT, 'x'); END`);
    try { await run(); } finally { for (const op of ['UPDATE', 'DELETE']) db.conn.exec(`DROP TRIGGER temp.keep_${op}`); } assert.deepEqual([seen(), A.listHolds().length], [['New#1', BOTH], 1], '전제 — 저장까지 마치고 대기를 못 고침'); const j = await run(); assert.deepEqual([A.listHolds().length, seen()], [0, ['New#1', BOTH]], JSON.stringify(j));
    await begin(['bm-usage']); assert.equal((await apply(csv(`폴란드,bm-linux,${scope},,${scope === 'group' ? 'vCenter A' : ''},password,svc,,All#1,,,,,`))).held, 1); await set(BOTH); const same = await run(); assert.deepEqual([A.listHolds().length, seen(), H.seen.length], [0, ['All#1', BOTH], 0], JSON.stringify(same)); assert.equal(same.results[0].reason, '같은 값이 이미 저장돼 있어 그대로 두었습니다 — 이번에는 로그인해 보지 않았습니다.', '붙어 볼 서버가 둘 있는데 ‘대상이 없어’ 라고 하지 않는다');
    const day = new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10); const memo = (ends, note) => csv(`폴란드,bm-linux,${scope},,${scope === 'group' ? 'vCenter A' : ''},password,svc,,All#1,,,${ends},,${note}`);
    for (const [ends, note, want] of [[day, '분기 교체', /파일의 만료일 · 메모는 넣지 않았습니다 — 그 계정을 열어 적으세요\.$/], [day, '', /파일의 만료일은 넣지/], ['', '분기 교체', /파일의 메모는 넣지/]]) { await begin(['bm-usage']); assert.equal((await apply(memo(ends, note))).held, 1); await set(BOTH); const left = await run(); assert.match(left.results[0].reason, want, '파일에 적은 것을 말없이 버리지 않는다'); }
    await begin(['bm-usage']); assert.equal((await apply(csv(`폴란드,bm-linux,${scope},,${scope === 'group' ? 'vCenter A' : ''},password,svc,,New#1,,,${day},,${'가'.repeat(199)} 나`))).held, 1); const db2 = KDB.openVaultDb().db; db2.conn.exec("CREATE TEMP TRIGGER keep_D BEFORE DELETE ON main.kv_hold BEGIN SELECT RAISE(ABORT, 'x'); END"); try { await run(); } finally { db2.conn.exec('DROP TRIGGER temp.keep_D'); }
    assert.equal(A.listHolds().length, 1, '전제 — 만료일 · 메모까지 저장하고 대기를 못 지움'); APPLY._resetImportForTest(); const again = await run(); assert.deepEqual([A.listHolds().length, again.results.some((x) => /파일의/.test(x.reason))], [0, false], JSON.stringify(again));
    await begin(['bm-usage']); assert.equal((await apply(memo(day, '분기 교체'))).held, 1); await set(BOTH); mk('s3', { username: '' }); V.invalidate(); db2.conn.exec("CREATE TEMP TRIGGER keep_D BEFORE DELETE ON main.kv_hold BEGIN SELECT RAISE(ABORT, 'x'); END"); let half; try { half = await run(); } finally { db2.conn.exec('DROP TRIGGER temp.keep_D'); } assert.match(half.results.map((x) => x.reason).join(), /대기 정리만 못 했습니다.+파일의 만료일 · 메모는 넣지 않았습니다/, `대기를 못 지운 답에도 싣는다 ${JSON.stringify(half.results)}`);
    if (scope !== 'group') continue;   // 구분 전체는 빈 목록을 저장하지 않는다
    await begin(ALL); assert.equal(KS._removeAccount(id).ok, true); V.invalidate(); const lost = (await V.buildScope({ corp: 'dca', kind: 'bm-linux' })).accounts.find((x) => x.level === 'group'); assert.deepEqual([lost?.missing, lost?.featuresUnknown], [true, true], '목록에 없는 계정은 무엇을 허용했는지도 모른다'); assert.match((await plan(file(scope, 'New#1', ['bm-usage', 'bm-storage', 'server-info']), options)).rows[0].reason, /허용 기능도 바꿉니다\(모름 → 사용률 · 스토리지 · 서버 정보\)/);
    await begin(ALL); const f = file(scope, 'New#1', ALL); const p = await plan(f, options); await set([]); let r = await put(f, options, p.planSig, [p.rows[0].line]); assert.deepEqual([r.ok, r.code, seen()], [false, 'moved', ['All#1', []]]); assert.match((await plan(f, options)).rows[0].reason, /허용 기능도 바꿉니다\(없음 → 모든 기능\)/);
    await begin(ALL); r = await apply(f); assert.equal(r.held, 1); await set([]); await run(); assert.deepEqual(seen(), ['All#1', []], '기다리는 동안 모두 끔');
    await set([...ALL, 'disk-audit-install']); assert.match((await plan(f, options)).rows[0].reason, /허용 기능도 바꿉니다\(사용률 · .*디스크 점검 프로그램 설치\(root\).* → 모든 기능\)/, '가져오기로 켤 수 없는 기능이 빠지는 것도 이름으로 말한다');
  }
}));

/* ── 시험하는 사이 바뀐 것 ─────────────────────────────────── */

let gid = '';
const setup = async () => { clean(); mk('s1', { username: '' }); approve('s1'); const g = await screen(TG.saveGroupAccount, { corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: '', input: { auth: 'password', username: 'svc', password: 'All#1' } }); assert.equal(g.ok, true, g.reason); gid = g.account.id; };
const line = (password) => { const s = raw('s1'); const r = BM.putBmServerSplits([{ sid: s.id, acct: gid, login: 'svc', password, expectAddr: addrKey(s.host, s.port, s.username) }], { by: 'rotate' }); assert.equal(r.ok, true, r.reason); };
const shoot = async (pass, hook, which) => { H.ok = () => pass; H.hook = hook; await TG.testRef({ ref: ref('s1'), which, by: 'own' }); H.hook = null; V.invalidate(); };

test('물려받기만 하던 서버를 시험하는 사이 ‘일부 기능에만’ 쓰는 전용 계정이 생겨도 — 이 서버만의 비밀번호의 결과는 물려받은 쪽 줄에 적는다(어느 쪽인지 밝히지 않은 시험도)', () => quiet(async () => {
  for (const which of ['shared', '']) for (const pass of [true, false]) {
    await setup(); line('Line#1'); await shoot(pass, () => { const r = BM.setBmServerOwn(raw('s1').id, { username: 'ops', password: 'Own#1', features: ['server-cmd'] }); assert.equal(r.ok, true, r.reason); }, which);
    const rows = (await V.importRows()).rows.filter((r) => r.name === 's1'); const state = (l) => rows.find((r) => r.level === l)?.state; assert.equal(state('group'), pass ? 'ok' : 'rejected', JSON.stringify([which, pass, rows.map((r) => [r.level, r.state])])); assert.notEqual(state('target'), pass ? 'ok' : 'rejected');
  }
}));

test('전용 비밀번호로 시험하는 사이 계정 이름만 바뀌었으면 — 보낸 적 없는 이름의 ‘확인됨’ · ‘거부됨’ 이 되지 않는다', () => quiet(async () => {
  for (const pass of [true, false]) { clean(); mk('s1', { password: 'Own#1', username: 'root' }); await shoot(pass, () => { const s = raw('s1'); const r = BM.saveBmServer({ ...s, username: 'ops', password: 'Own#1' }); assert.equal(r.ok, true, r.reason); }, 'own'); assert.equal(raw('s1').username, 'ops'); assert.equal((await rowOf('s1')).state, 'unverified'); await shoot(pass, null, 'own'); assert.equal((await rowOf('s1')).state, pass ? 'ok' : 'rejected'); }
}));

test('공통 비밀번호로 한 대 먼저 확인하는 사이 일괄 변경이 그 서버만의 다른 비밀번호를 두었으면 — 그 거부로 공통 계정을 멈추지 않는다. 바꾸기 전에 둔 같은 값의 줄이면 그 거부는 공통 비밀번호의 것이다', () => quiet(async () => {
  for (const v of ['Line#1', 'All#1', '']) { await setup(); H.ok = () => false; H.hook = v ? () => line(v) : null; const s = raw('s1'); const p = await SVC.probeOne([{ s, ef: REFS.effectiveAccountOf(s) }], { accById: SVC.accountLookup(), by: 'own' }); H.hook = null; const moved = v === 'Line#1'; assert.equal(p.ok, false); assert.equal(JSON.stringify(ST.listAccountStops()).includes(gid), !moved, JSON.stringify([v, p.tell, ST.listAccountStops()])); assert.equal(p.tell.includes('비밀번호를 바꿔'), moved, p.tell); }
}));

test('여러 대상을 묶은 대기를 저장하는 사이 바뀌거나 없어진 대상은 변경 이력에 적는다 — ‘됨’ 으로만 남아 이름에 나온 대상이 저장된 줄 알았다', () => quiet(async () => {
  const last = () => A.vaultHistory({ limit: 20 }).find((x) => x.event === 'hold-applied')?.detail;
  for (const [how, want] of [['모두', ''], ['없어짐', '대상 2대 저장 · 1대는 바뀌거나 없어져 넣지 않음']]) {
    clean(); for (const n of ['w1', 'w2', 'w3']) mk(n, { os: 'windows', username: 'Administrator', password: 'Old#0' }); assert.equal((await apply(csv(dom('w1'), dom('w2'), dom('w3')))).held, 3);
    if (how !== '모두') BM.removeBmServer(raw('w1').id); const j = await run(); assert.deepEqual([now('w2')[0], now('w3')[0], A.listHolds().length], ['Dom#1', 'Dom#1', 0], JSON.stringify(j)); assert.equal(last(), want, how);
  }
  clean(); for (const n of ['w1', 'w2', 'w3']) mk(n, { os: 'windows', username: 'Administrator', password: 'Old#0' }); assert.equal((await apply(csv(dom('w1'), dom('w2'), dom('w3')))).held, 3); const h = A.listHolds()[0]; assert.equal(A.keepHold(h.id, [ref('w3')], { by: 'own', moved: 1 }).ok, true); assert.equal(last(), '대상 1대 저장 · 1대는 바뀌거나 없어져 넣지 않음 · 1대는 기다림', '바뀐 것을 저장했다고 세지 않는다');
}));

test('바로 저장한 계정의 대기를 지우지 못했으면 그렇게 말한다 — ‘기다리는 것 0건’ 이라면서 대기가 남아 있었다. 다시 시험하면 정리된다', () => quiet(async () => {
  const file = csv('폴란드,bm-linux,all,,,password,qmon,,Q#1,,,,,'); clean(); let r = await apply(file); assert.deepEqual([r.ok, r.held, r.direct, r.note, A.listHolds().length], [true, 0, 1, undefined, 0]);
  clean(); const db = KDB.openVaultDb({ create: true }).db; db.conn.exec("CREATE TEMP TRIGGER keep BEFORE DELETE ON main.kv_hold BEGIN SELECT RAISE(ABORT, 'x'); END"); try { r = await apply(file); } finally { db.conn.exec('DROP TRIGGER temp.keep'); }
  assert.deepEqual([r.ok, r.held, r.direct, A.listHolds().length], [true, 0, 1, 1]); assert.match(r.note, /^1건은 계정을 저장했지만 대기를 정리하지 못해 ‘접속 시험을 기다리는 계정’ 에 남아 있습니다/); assert.equal(A.acctFor('dca', 'bm-linux').username, 'qmon');
  const j = await run(); assert.deepEqual([A.listHolds().length, A.acctFor('dca', 'bm-linux').password], [0, 'Q#1'], JSON.stringify(j)); assert.equal(H.seen.length, 0, '붙을 대상이 없다 — 보낸 것도 없다');
}));

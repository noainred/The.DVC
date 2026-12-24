// 키볼트 단계 3 — 2단계 고침(화면이 본 회차 · 두 쪽)과 합친 뒤의 가져오기(합친 자리의 반증 MS1~4). 설계 docs/design/key-vault/README.md §12.
//   재는 것은 글자가 아니라 가짜 장비가 받은 로그인과 저장소에 남은 값이다(도구는 _keyvaultImportKit.js).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const { A, BM, GW, H, JOB, K, OPS, REFS, TG, V, addrKey, all, apply, approve, can, csv, group, hold, holds, mk, own, plan, quiet, raw, reset, rowOf, run, sleep, uses, vm, world } = await import('./_keyvaultImportKit.js');
const ST = await import('../src/sshaccess/state.js'); const G = await import('../src/gpu/settings.js');
const clean = () => { reset(); for (const o of ['linux', 'windows', 'all']) ST.setAssign('vcA', o, null); H.seen.length = 0; };
const one = (j) => (j.results || []).map((x) => x.reason).join(' / '); const ref = (n) => `bm:${raw(n).id}`; const gone = () => { for (const h of holds()) A.dropHolds([h.id], { by: 'own' }); K._resetAttemptsForTest(); };
const bmOf = (n, acc) => { const s = raw(n); return { ok: BM.inheritActive(s), split: BM.isSplitOwn(s), pw: s.password, acc: REFS.effectiveAccountOf(s, { shared: true }).accountId === acc }; };
/** 화면의 저장 — 한 대 먼저 확인할 것을 물으면 nth 번째로 답한다. */
const screen = async (f, o, nth = 0) => { const d = await f({ ...o, dryRun: true, by: 'own2' }); return f({ ...o, by: 'own2', ...(d.code === 'need-verify' ? { verifyServerId: d.candidates[Math.min(nth, d.candidates.length - 1)].id } : {}) }); };
const line = async (corp, kind, level) => { V.invalidate(); return (await V.buildScope({ corp, kind })).accounts.find((a) => a.level === level); };
/** 전용 계정을 일부 기능에만 쓰는 서버. */
const split = (name, features = ['server-cmd'], o = {}) => { mk(name, { password: 'Own#1', ...o }); const r = BM.setBmServerOwn(raw(name).id, { username: raw(name).username, password: 'Own#1', features }); assert.equal(r.ok, true, r.reason); };

/* ── MS1 저장하려는 사이 그 자리가 바뀌었다 ───────────────────── */

test('MS1 VM 묶음에 로그인하는 사이 사람이 메모만 고쳤다 — 저장하지 않고, 다시 누르면 이어진다고 말한다. 값을 고쳤으면 덮지 않고 대기를 지우라고 한다', () => quiet(async () => {
  for (const what of ['메모', '값']) {
    clean(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); const save = (input, o, nth) => screen(TG.saveGroupAccount, { corp: 'dca', kind: 'vm-linux', groupId: 'vcA|linux', acct: '', input: { auth: 'password', username: 'svc', ...input }, ...o }, nth); assert.equal((await save({ password: 'One#1' })).ok, true);
    assert.equal((await apply(csv(group('vCenter A', 'svc', 'Two#2')))).held, 1); const g = await line('dca', 'vm-linux', 'group'); let p; GW.hook = async () => { p = await save(what === '메모' ? { note: '사람' } : { password: 'Person#9' }, { acct: g.acct, rev: g.rev }, 1); }; const j = await run(); assert.equal(p.ok, true, p.reason);
    const now = () => G.loadGpuGuestSettings().vcenters.vcA.password; assert.deepEqual([j.ok, j.held, now()], [0, 1, what === '메모' ? 'One#1' : 'Person#9'], JSON.stringify(j)); assert.doesNotMatch(one(j) + hold().why, /화면을 다시/, '화면이 없는 대기에 화면을 다시 읽으라고 한다');
    if (what === '메모') { assert.match(hold().why, /저장하지 않았습니다 — 접속 시험을 다시 누르면 이어서 합니다/); const j2 = await run(); assert.deepEqual([j2.ok, now(), holds().length], [1, 'Two#2', 0], JSON.stringify(j2)); assert.equal(A.metaOf(A.groupPlace('vm', 'dca', 'vm-linux', 'vcA|linux'), '')?.note, '사람', '사람이 적은 메모가 남는다'); }
    else { assert.match(hold().why, /묶음의 계정이 바뀌었습니다.*덮지 않았습니다. 이 대기를 지우고/); const n = GW.guest.length; await run(); assert.deepEqual([GW.guest.length, now()], [n, 'Person#9'], '다시 눌러도 보내지도 덮지도 않는다'); }
  }
}));

test('MS1 구분 전체 — 기다리는 동안이나 로그인하는 사이 사람이 고쳤으면(메모만이어도) 덮지 않고, 대기를 지우라고 말한다. 다시 눌러도 같은 말이다', () => quiet(async () => {
  for (const when of ['기다리는 동안', '로그인하는 사이']) {
    clean(); for (const n of ['a1', 'a2']) { mk(n, { vcenterId: 'vcK' }); approve(n, 'dcb'); } const kind = (input) => screen(OPS.saveKindAccount, { input: { corp: 'dcb', kind: 'bm-linux', auth: 'password', username: 'mon', ...input } }); assert.equal((await kind({ password: 'All#0' })).ok, true);
    assert.equal((await apply(csv(all('mon', 'All#1')))).held, 1); const cur = A.acctFor('dcb', 'bm-linux'); const memo = () => kind({ id: cur.id, updatedAt: cur.updatedAt, note: '사람' }); let p; if (when === '기다리는 동안') p = await memo(); else H.hook = async () => { p = await memo(); };
    for (let k = 0; k < 2; k += 1) { const j = await run(); assert.equal(p.ok, true, p.reason); assert.deepEqual([j.ok, j.held], [0, 1], JSON.stringify(j)); assert.match(hold().why, /구분 전체 계정이 바뀌었습니다.*이 대기를 지우고/, `${when} ${k}`); assert.doesNotMatch(hold().why, /화면을 다시/); }
    assert.deepEqual([A.acctFor('dcb', 'bm-linux').password, A.acctFor('dcb', 'bm-linux').note], ['All#0', '사람']);
  }
}));

/* ── MS2 풀린 승인을 말한다 ───────────────────────────────────── */

test('MS2 물려받던 서버에 전용 계정을 가져오면 — 미리보기가 승인이 풀린다고 말하고, 적용 · 접속 시험의 결과가 몇 대인지 말한다. 일부 기능에만 쓰는 계정이면 승인이 남아 말하지 않는다', () => quiet(async () => {
  clean(); mk('x1', { username: '' }); mk('x2', { username: '' }); mk('x3', { username: '' }); approve('x1'); approve('x2'); const some = own('x2', 'root', 'Own#2').replace(/,,$/, ',"server-cmd",'); const f = csv(own('x1', 'root', 'Own#1'), some, own('x3', 'root', 'Own#3'));
  const p = await plan(f); assert.deepEqual(p.rows.map((r) => /물려받던 계정의 승인이 풀립니다/.test(r.reason)), [true, false, false], JSON.stringify(p.rows.map((r) => r.reason))); const r = await apply(f); assert.deepEqual([r.ok, r.saved, r.inheritLost], [true, 3, 1], JSON.stringify(r)); assert.match(r.note, /승인이 풀린 서버가 1대 있습니다/); assert.deepEqual([bmOf('x1').ok, bmOf('x2').ok, bmOf('x2').split], [false, true, true]);
  clean(); const w = ['d1', 'd2', 'd3']; for (const n of w) mk(n, { os: 'windows', username: '' }); approve('d1'); approve('d3'); const d = csv(...w.map((n) => own(n, 'svc', 'Dom#1', { kind: 'bm-windows', auth: 'domain', domain: 'CORP' }))); const q = await apply(d); assert.deepEqual([q.held, q.inheritLost, bmOf('d1').ok], [3, undefined, true], '아직 저장하지 않았다');
  const seen = []; const s = await JOB.startTest({ by: 'own', onRelease: (x) => seen.push(x) }); const j = await s.finished; assert.equal(j.ok, 3, JSON.stringify(j)); assert.match(one(j), /승인이 풀린 서버가 2대 있습니다/); assert.deepEqual([seen[0].inheritLost, w.map((n) => bmOf(n).ok)], [2, [false, false, false]]);
}));

/* ── MS3 기다리는 동안 사람이 고친 허용 기능 ──────────────────── */

test('MS3 기능을 정하지 않은 행 — 기다리는 동안 사람이 줄인 허용 기능을 되돌리지 않는다(나눠 쓰던 서버도 · 모든 기능에 쓰던 서버도). 파일이 기능을 정한 행은 그대로 넣되, 그 사이 사람이 기능을 고쳤으면 넣지 않고 말한다', () => quiet(async () => {
  const w = (n, feats = '') => `폴란드,bm-windows,target,${n},,domain,svc,CORP,Dom#1,,,,${feats ? `"${feats}"` : ''},`; const save = async (n, input) => { V.invalidate(); const t = await V.buildTarget(ref(n)); const r = await TG.saveTargetAccount({ ref: ref(n), rev: t.rev, expectAddr: t.expectAddr, input: { auth: 'domain', username: 'svc', domain: 'CORP', ...input }, verify: false, by: 'own2' }); assert.equal(r.ok, true, r.reason); };
  for (const [was, file, then, want] of [[['bm-usage', 'server-cmd'], '', ['bm-usage'], ['bm-usage']], [null, '', ['bm-usage'], ['bm-usage']], [['bm-usage'], '', null, null], [['bm-usage'], 'server-cmd', ['bm-usage'], ['server-cmd']], [['bm-usage', 'server-cmd'], 'bm-usage;server-cmd', ['bm-usage'], 'left'], [null, 'server-cmd', ['bm-usage'], 'left'], [['bm-usage'], 'server-cmd', null, 'left']]) {
    clean(); for (const n of ['w1', 'w2']) mk(n, { os: 'windows', username: 'Administrator', password: 'Old#0' }); await save('w2', { password: 'Old#1', features: was }); assert.equal((await apply(csv(w('w1'), w('w2', file)))).held, 2); await save('w2', { features: then }); assert.deepEqual(raw('w2').ownFeatures ?? null, then);
    const j = await run(); if (want === 'left') { assert.deepEqual([j.ok, j.skipped, raw('w1').password, raw('w2').password, raw('w2').ownFeatures ?? null], [1, 1, 'Dom#1', 'Old#1', then], JSON.stringify([was, file, then, j])); assert.match(j.results.map((x) => x.reason).join(), /기다리는 동안 주소나 계정\(허용 기능 포함\)이 바뀌어 넣지 않았습니다/); continue; }
    assert.equal(j.ok, 2, JSON.stringify(j)); assert.deepEqual([raw('w2').password, raw('w2').ownFeatures ?? null], ['Dom#1', want], JSON.stringify([was, file, then]));
  }
}));

/* ── MS4 전용 계정을 일부 기능에만 쓰는 서버 ──────────────────── */

test('MS4 승인을 기다리는 서버가 모두 전용 계정을 나눠 쓰는 서버여도 — ‘한 대 먼저 확인합니다’ 라고 했으면 정말 한 대에 붙어 본다. 틀린 값은 저장되지 않는다', () => quiet(async () => {
  for (const [what, file] of [['묶음', () => csv(group('vCenter A', 'svc', 'Grp#1', { kind: 'bm-linux' }))], ['구분 전체', () => csv(all('svc', 'Grp#1', '폴란드'))]]) for (const good of [true, false]) {
    clean(); split('s1'); split('s2'); H.ok = (ip, u, p) => u !== 'svc' || (good && p === 'Grp#1'); const p = await plan(file()); assert.deepEqual([p.rows[0].n, p.rows[0].wait], [2, 'check'], what); assert.equal((await apply(file())).held, 1); assert.equal(H.seen.length, 0);
    const j = await run(); const sent = H.seen.filter((x) => x.includes(' svc/')); const id = what === '묶음' ? ST.assignFor('vcA', 'linux')?.account : A.acctFor('dca', 'bm-linux')?.id;
    if (good) { assert.ok(sent.length >= 1, '로그인 없이 저장했다'); assert.deepEqual([j.ok, !!id, bmOf('s1', id), bmOf('s2', id)], [1, true, { ok: true, split: true, pw: 'Own#1', acc: true }, { ok: true, split: true, pw: 'Own#1', acc: true }], `${what} ${JSON.stringify(j)}`); }
    else assert.deepEqual([j.rejected, sent.length, !!id, bmOf('s1').ok], [1, 1, false, false], `${what} ${JSON.stringify(j)}`);
  }
}));

test('MS4 같은 파일이 일부 기능에만 쓰는 전용 계정을 넣는 서버 — 나머지 기능은 물려받으므로 확인할 후보에 남는다(계정 이름이 바뀌어도). 모든 기능의 전용 계정이면 빠져 바로 저장된다', () => quiet(async () => {
  for (const some of [true, false]) {
    clean(); mk('m1', { username: '' }); const f = csv(own('m1', 'ops', 'Own#9').replace(/,,$/, some ? ',"server-cmd",' : ',,'), all('svc', 'Grp#1', '폴란드')); const p = await plan(f); assert.deepEqual([p.rows[1].n, p.rows[1].wait], [1, some ? 'check' : 'direct'], p.rows[1].reason); assert.match(p.rows[1].reason, /대상 1대에 걸립니다\(같은 파일의 전용 계정 1대 포함\)/);
    const r = await apply(f); assert.deepEqual([r.ok, r.held], [true, some ? 1 : 0], JSON.stringify(r)); if (!some) { assert.deepEqual([H.seen.length, A.acctFor('dca', 'bm-linux')?.username], [0, 'svc']); continue; }
    H.ok = (ip, u) => u !== 'ops'; const j = await run(); const id = A.acctFor('dca', 'bm-linux')?.id; assert.ok(H.seen.some((x) => x.endsWith(' svc/Grp#1')), H.seen.join()); assert.deepEqual([!!id, bmOf('m1', id)], [true, { ok: true, split: true, pw: 'Own#9', acc: true }], JSON.stringify(j)); assert.equal(uses('m1'), 'svc/Grp#1');
  }
}));

test('MS4 모든 기능에 전용 계정을 쓰는 서버는 묶음 · 구분 전체에 걸리지 않는다 — 같은 파일이 그 값을 바꿔도 대수에 넣지 않는다', () => quiet(async () => {
  clean(); mk('f1', { password: 'Own#1' }); mk('f2', { username: '' }); const p = await plan(csv(own('f1', 'root', 'Own#2'), all('svc', 'Grp#1', '폴란드'))); assert.deepEqual([p.rows[1].n, p.rows[1].wait, /같은 파일의 전용 계정/.test(p.rows[1].reason)], [1, 'check', false], p.rows[1].reason);
}));

/* ── 함께 고친 것 ─────────────────────────────────────────────── */

test('이 서버만의 비밀번호로 통한 것은 공통 비밀번호가 맞다는 증거가 아니다 — 거부된 공통 비밀번호를 풀지 않는다', () => quiet(async () => {
  for (const mine of [true, false]) {
    clean(); mk('s1', { username: '' }); approve('s1'); const g = await screen(TG.saveGroupAccount, { corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: '', input: { auth: 'password', username: 'svc', password: 'Bad#1' } }); assert.equal(g.ok, true, g.reason); const s = raw('s1');
    if (mine) { const r = BM.putBmServerSplits([{ sid: s.id, acct: g.account.id, login: 'svc', password: 'Line#1', expectAddr: addrKey(s.host, s.port, s.username) }], { by: 'rotate' }); assert.equal(r.ok, true, r.reason); }
    for (let i = 0; i < 4; i += 1) mk(`x${i}`, { vcenterId: 'vcK' }); assert.equal((await apply(csv(...[0, 1, 2, 3].map((i) => own(`x${i}`, 'svc', 'Bad#1', { corp: '한국' }))))).saved, 4); H.ok = () => false; const j = await run(); assert.deepEqual([j.rejected, j.skipped, (await can()).blocked], [3, 1, 1], JSON.stringify(j));
    await sleep(5); H.ok = (ip, u, p) => p === (mine ? 'Line#1' : 'Bad#1'); H.seen.length = 0; const t = await TG.testRef({ ref: ref('s1'), which: 'shared', by: 'own' }); assert.deepEqual([t.ok, H.seen[0]?.split(' ')[1]], [true, mine ? 'svc/Line#1' : 'svc/Bad#1'], JSON.stringify(t)); assert.deepEqual([(await rowOf('s1')).state, (await rowOf('s1')).split ?? ''], ['ok', mine ? 'own' : ''], '통한 시험이 ‘확인됨’ 으로 남지 않았다');
    assert.equal((await can()).blocked, mine ? 1 : 0, mine ? '이 서버만의 비밀번호가 통한 것으로 공통 비밀번호를 풀었다' : '공통 비밀번호가 통했으면 풀린다');
  }
  gone();
}));

test('이 서버만의 비밀번호로 시험하는 사이 그 줄이 바뀌었으면 — 옛 값의 결과를 새 값의 ‘확인됨’ · ‘거부됨’ 으로 적지 않는다', () => quiet(async () => {
  for (const pass of [true, false]) {
    clean(); mk('s1', { username: '' }); approve('s1'); const g = await screen(TG.saveGroupAccount, { corp: 'dca', kind: 'bm-linux', groupId: 'vcA', acct: '', input: { auth: 'password', username: 'svc', password: 'All#1' } }); assert.equal(g.ok, true, g.reason);
    const line = (password) => { const s = raw('s1'); const r = BM.putBmServerSplits([{ sid: s.id, acct: g.account.id, login: 'svc', password, expectAddr: addrKey(s.host, s.port, s.username) }], { by: 'rotate' }); assert.equal(r.ok, true, r.reason); }; line('Line#1');
    H.ok = () => pass; H.hook = () => { line('Line#2'); }; H.seen.length = 0; const t = await TG.testRef({ ref: ref('s1'), which: 'shared', by: 'own' }); assert.deepEqual([t.ok, H.seen.length, H.seen[0]?.split(' ')[1], (await rowOf('s1')).state], [pass, 1, 'svc/Line#1', 'unverified'], JSON.stringify(t));
  }
}));

test('엣지가 수집하는 서버를 사용자가 만든 구분으로 적으면 — 할 수 없는 일(구분 바꾸기)을 시키지 않는다', () => quiet(async () => {
  clean(); const k = await OPS.saveKind({ input: { key: 'db-linux', name: 'DB 서버', base: 'bm-linux', auths: ['password'], features: null }, create: true, by: 'own' }); assert.equal(k.ok, true, k.reason); mk('e1', { agent: 'edge-1' }); mk('c1');
  const p = await plan(csv(own('e1', 'root', 'E#1', { kind: 'db-linux' }), own('c1', 'root', 'E#1', { kind: 'db-linux' }))); assert.match(p.rows[0].reason, /엣지가 수집하는 서버는 사용자가 만든 구분에 넣을 수 없습니다. kind 칸을 ‘베어메탈 Linux’ 로 고쳐 주세요/); assert.match(p.rows[1].reason, /키볼트에서 대상의 구분을 먼저 바꾸거나 kind 칸을 고쳐 주세요/);
}));

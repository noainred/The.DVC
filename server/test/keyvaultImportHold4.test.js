// 키볼트 단계 3 — 가져오기 ‘한 대 먼저’ 의 넷째 고침(합친 판의 반증 ENG-1~5 · P1~P3 · R5W-1 · 2 · 4 · 7). 설계 docs/design/key-vault/README.md §12.
//   재는 것은 글자가 아니라 가짜 장비가 받은 로그인과 저장소에 남은 값이다(도구는 _keyvaultImportKit.js).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';

process.env.IDRAC_POLL_CONCURRENCY = '1';   // ENG-1: 한 대씩 돌게 — 차례를 기다리는 장비를 만든다(모듈을 읽기 전에)
const { A, APPLY, BM, GW, H, JOB, K, PLAN, POLL, REG, SR, V, all, apply, approve, can, csv, fakeIdrac, group, hold, holds, latch, mk, own, plan, raw, reset, rowOf, run, sleep, until, vm, world } = await import('./_keyvaultImportKit.js');
const U = 'svc@corp.example'; const VM = (o) => ({ kind: 'vm-linux', ...o }); const EDGE = { agent: 'edge-pl' };
const sum = (j) => j.ok + j.rejected + j.failed + j.held + j.skipped + j.unverified + j.edge; const whole = (j) => { assert.equal(j.done, j.total, JSON.stringify(j)); assert.equal(sum(j), j.total, JSON.stringify(j)); };

/* ── ENG-1 묻는 것도 쓰기다 ───────────────────────────────────── */

test('ENG-1 주기 시작 때 읽은 옛 값이, 그 사이 거부돼 멈춘 새 값의 정지를 지우지 않는다 — 다음 주기에 틀린 값이 다시 나가지 않는다', async () => {
  reset(); const a = await fakeIdrac(() => 'Old#1'); const b = await fakeIdrac(() => 'Old#1'); for (const [i, h] of [[0, a], [1, b]]) REG.addServer({ id: `i${i}`, name: `b${i}`, host: h.host, username: 'root', password: 'Old#1', type: 'idrac', enabled: true, datacenterId: 'dca' });
  const l = latch(); a.slow = l.shut; const wrong = () => b.pws.filter((x) => x === 'Wrong#1').length; const p = POLL.pollNow(); await until(() => a.pws.length, '주기가 앞 장비에 로그인'); a.slow = 0; assert.equal(b.pws.length, 0, '앞 장비를 읽는 중이라 아직 차례가 아니다');
  assert.equal((await apply(csv(own('b1', 'root', 'Wrong#1', { kind: 'idrac' })))).saved, 1); const j = await run(); assert.deepEqual([j.rejected, (await rowOf('b1')).state, wrong()], [1, 'rejected', 1], JSON.stringify(j)); l.open(); await p; assert.equal((await rowOf('b1')).state, 'rejected', '옛 값을 든 주기가 새 값의 정지를 지웠다');
  await POLL.pollNow(); assert.equal(wrong(), 1, '거부된 값이 다음 주기에 다시 나갔다');
});

test('ENG-1 정지를 묻는 자리(authStopFor)에 넘기는 iDRAC 대상은 지금 등록부와 견줄 수 있는 것이다', () => {
  for (const f of ['idrac/poller.js', 'diskbad/scan.js']) { const s = stripComments(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')); assert.ok(/authStopFor\(/.test(s), f); assert.deepEqual([...s.matchAll(/authStopFor\((\w+)\(/g)].map((m) => m[1]).filter((x) => x !== 'idracResultDev'), [], f); assert.doesNotMatch(s, /authStopFor\((?!idracResultDev\()/, f); }
});

/* ── ENG-2 보냈는데 답이 없는 로그인 ──────────────────────────── */

test('ENG-2 거부 대신 연결을 끊는 서버 — 대기 하나에 한 대만 나가고, 도메인 계정은 합쳐 세 번에서 멈춘다. 대기를 ‘거부됨’ 으로 적지는 않는다', async () => {
  reset(); H.cut = true; H.ok = () => false; for (let i = 0; i < 16; i += 1) mk(`s${i}`); for (let k = 0; k < 4; k += 1) { await apply(csv(...[0, 1, 2, 3].map((i) => own(`s${k * 4 + i}`, U, 'Wrong#1')))); await sleep(4); }
  const j = await run(); whole(j); assert.equal(H.seen.length, 3, H.seen.join()); assert.deepEqual([j.rejected, j.held > 0, holds().some((h) => h.rejected)], [0, true, false], JSON.stringify(j)); assert.ok(j.results.some((x) => /비밀번호를 보낸 뒤 맞는지 답을 받지 못했습니다 — 거부였을 수 있어 다른 대상에는 보내지 않았습니다/.test(x.reason)), JSON.stringify(j.results)); assert.ok(j.results.some((x) => /잇따라 거부되거나 답을 받지 못해 보내지 않았습니다/.test(x.reason)), '거부라고 단정하지 않는다');
  const s = await JOB.startTest({ by: 'own' }); assert.deepEqual([s.ok, H.seen.length], [false, 3], '다시 눌러도 더 나가지 않는다');
});

test('ENG-2 답이 없던 값은 틀린 것으로 적지 않는다 — 계정 화면에서 통하면 풀리고, 새로 가져오면 다시 보낸다. 닿지 않은 것은 세지 않는다', async () => {
  const k = K.attemptKey({ auth: 'domain', username: U, password: 'P#1' }); K._resetAttemptsForTest(); for (let i = 0; i < 3; i += 1) K.noteMiss(k, { now: 10 + i, sure: false }); assert.deepEqual([K.blockOf(k), K.isVague(k)], ['tripped', true]); K.noteFresh([k], { now: 20 }); assert.deepEqual([K.blockOf(k), K.isVague(k)], ['', false], '거부된 적 없는 값이다'); K.noteMiss(k, { now: 30 }); assert.equal(K.isVague(k), false); K.noteMiss(k, { now: 31, sure: false }); K.notePass(k, { now: 40 }); assert.deepEqual([K.blockOf(k), K.isVague(k)], ['', false]);
  reset(); for (const n of ['c0', 'c1', 'c2']) mk(n, { port: 1 }); await apply(csv(...['c0', 'c1', 'c2'].map((n) => own(n, U, 'P#1')))); for (let i = 0; i < 4; i += 1) { const j = await run(); whole(j); assert.equal(j.held, 3); } assert.equal((await can()).blocked, 0, '비밀번호가 나가지 않은 실패는 거부로 세지 않는다'); K._resetAttemptsForTest();
});

test('ENG-2 구분 전체 계정과 바로 저장한 대상도 같다 — 연결을 끊는 서버에 한 대만 · 세 번에서 멈춘다', async () => {
  reset(); H.cut = true; H.ok = () => false; for (let i = 0; i < 4; i += 1) { mk(`a${i}`, { vcenterId: 'vcK' }); approve(`a${i}`, 'dcb'); } await apply(csv(all('mon', 'All#1'))); let j = await run(); assert.deepEqual([H.seen.length, j.held], [1, 1], JSON.stringify(j)); assert.equal(hold().rejected, false);
  reset(); H.cut = true; H.ok = () => false; for (let i = 0; i < 6; i += 1) mk(`d${i}`); assert.equal((await apply(csv(...[0, 1, 2, 3, 4, 5].map((i) => own(`d${i}`, 'root', 'Same#1'))))).saved, 6); j = await run(); whole(j); assert.deepEqual([H.seen.length, j.failed, j.skipped], [3, 3, 3], JSON.stringify(j));
});

/* ── ENG-3 · R5W-4 결과의 합과 까닭 ───────────────────────────── */

test('ENG-3 먼저 붙어 본 VM 의 vCenter 가 로그인하는 사이 끊겼다 — 합이 처음 수와 같고, 바뀌었다고 하지 않는다', async () => {
  reset(); const a = vm('vcA', 1); const k = vm('vcK', 1); world([['vcA'], ['vcK']], [a, k]); assert.equal((await apply(csv(own(a.name, U, 'Vm#1', VM()), own(k.name, U, 'Vm#1', VM({ corp: '한국' }))))).held, 2); GW.hook = async () => { world([['vcA', 'pending'], ['vcK']], [k]); };
  const end = []; const s = await JOB.startTest({ by: 'own', onEnd: (x) => end.push(x) }); const j = await s.finished; whole(j); assert.deepEqual([j.total, j.ok, j.held, j.skipped, end[0].done], [2, 1, 1, 0, 2], JSON.stringify(j)); assert.deepEqual(j.results.map((x) => [x.name.startsWith('vcA-g1'), x.result, /로그인은 통했지만 그 사이 대상을 읽지 못해/.test(x.reason)]), [[true, 'held', true]]); assert.equal(holds().length, 1, '남은 대상은 대기에 있다');
});

test('R5W-4 대상이 모두 바뀐 대기 — 나머지 줄이 ‘확인된 뒤에 저장합니다’ 라고 하지 않고, 그 뒤로는 단추의 수에서 빠진다', async () => {
  reset(); const xs = ['m0', 'm1', 'm2']; for (const n of xs) mk(n); await apply(csv(...xs.map((n) => own(n, U, 'P#1')))); assert.equal((await can()).holds, 3); for (const n of xs) { const s = raw(n); const r = BM.saveBmServer({ ...s, host: s.host.replace('127.0', '127.9'), password: '' }); assert.equal(r.ok, true, r.reason); } V.invalidate();
  const j = await run(); whole(j); assert.deepEqual([H.seen.length, j.held], [0, 3]); assert.ok(j.results.some((x) => /대상이 모두 바뀌어 저장하지 않습니다 — 이 대기를 지우세요/.test(x.reason)), JSON.stringify(j.results)); assert.ok(!j.results.some((x) => /확인된 뒤에 저장합니다/.test(x.reason))); const c = await can(); assert.deepEqual([c.holds, c.already.gone], [0, 3]); const s = await JOB.startTest({ by: 'own' }); assert.deepEqual([s.code, /대상이 모두 바뀐 것 3건/.test(s.reason)], ['nothing', true], s.reason);
});

test('X5 표에서 잘린 줄은 줄 수가 아니라 대상 수로 센다', async () => {
  const src = stripComments(fs.readFileSync(new URL('../src/keyvault/importTest.js', import.meta.url), 'utf8')); const keep = Number(/KEEP = ([\d_]+)/.exec(src)[1].replace(/_/g, '')); assert.ok(keep > 0);
  // 거부가 아닌 줄을 KEEP 만큼 채운 뒤 ‘나머지 대상 N대’ 한 줄이 잘린다 — 닿지 않는 대상 KEEP 대(저마다 한 줄)와 확인이 안 되는 도메인 대기 하나(세 대 = 두 줄)
  reset(); const names = Array.from({ length: keep }, (_, i) => `k${i}`); const deps = { testRef: async () => ({ ok: false, kind: 'connect', reason: 'x' }) }; for (const n of ['z0', 'z1', 'z2']) mk(n, { port: 1 }); mk('seed'); await apply(csv(own('seed', 'root', 'P#1'))); await apply(csv(...['z0', 'z1', 'z2'].map((n) => own(n, U, 'P#1'))));
  const l = APPLY.lastImport(); const one = l.targets[0]; l.targets.splice(0, l.targets.length, ...names.map((n) => ({ ...one, ref: `bm:${n}`, name: n, key: null, sig: '' }))); JOB._setImportTestForTest(deps); const rows = await V.importRows(); const x = rows.rows.find((r) => r.name === 'seed'); for (const n of names) rows.rows.push({ ...x, ref: `bm:${n}`, name: n, state: 'unverified', canTest: true, reach: 'now' });
  const j = await run(); whole(j); assert.equal(j.total, keep + 3); assert.equal(j.results.reduce((s, r) => s + (r.n || 1), 0) + j.cut, j.total - j.ok, `잘린 수 ${j.cut}`); assert.ok(j.cut >= 1);
  JOB._setImportTestForTest(null);
});

/* ── ENG-5 대역이 바뀐 것은 장비의 변화가 아니다 ──────────────── */

test('ENG-5 기다리는 동안 스캔 대역의 비밀번호만 바뀌거나 대역이 지워져도 그 장비들의 대기는 그대로다. 장비 항목의 값이 바뀌었으면 넣지 않는다', async () => {
  for (const how of ['대역 비밀번호', '대역 지움', '장비 값']) {
    reset(); const rid = SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }).id; try {
      for (let i = 0; i < 3; i += 1) { const b = await fakeIdrac(() => 'Dom#1'); REG.addServer({ id: `r${i}`, name: `r${i}`, host: b.host, username: 'root', password: 'Rng#0', type: 'idrac', enabled: true, datacenterId: 'dca', scanRangeId: rid }); }
      assert.equal((await apply(csv(...[0, 1, 2].map((i) => own(`r${i}`, U, 'Dom#1', { kind: 'idrac' }))))).held, 3); if (how === '대역 비밀번호') SR.saveScanRanges({ id: rid, datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#NEW', enabled: false }); else if (how === '대역 지움') SR.removeScanRanges(rid); else for (let i = 0; i < 3; i += 1) REG.updateServer(`r${i}`, { ...REG.loadRegistryShared().find((s) => s.id === `r${i}`), password: 'Hand#1' }); V.invalidate();
      const j = await run(); whole(j); const pw = REG.loadRegistryShared().map((s) => s.password); assert.deepEqual([j.ok, [...new Set(pw)]], how === '장비 값' ? [0, ['Hand#1']] : [3, ['Dom#1']], `${how} ${JSON.stringify(j)}`);
    } finally { try { SR.removeScanRanges(rid); } catch { /* 이미 지웠다 */ } }
  }
});

/* ── P1 확인한 뒤에 넣기로 한 것은 확인 없이 넣지 않는다 ──────── */

const EDGES = ['e1', 'e2', 'e3']; const edgeUp = () => { reset(); for (const n of EDGES) mk(n, EDGE); world([['vcA'], ['vcK']], [vm('vcA', 1)]); }; const none = () => EDGES.map((n) => raw(n).password || '').join('');
test('P1 붙어 볼 VM 이 꺼지거나 그 행만 고쳐 다시 가져오면, 남은 엣지 서버에 로그인 없이 저장하지 않는다 — 까닭과 할 일을 말한다', async () => {
  const file = (pw) => csv(own('vcA-g1', U, pw, VM()), ...EDGES.map((n) => own(n, U, pw)));
  edgeUp(); GW.allow = () => false; assert.equal((await apply(file('Wrong#1'))).held, 4); world([['vcA'], ['vcK']], [vm('vcA', 1, { powerState: 'POWERED_OFF' })]); let j = await run(); whole(j); assert.deepEqual([j.held, j.unverified, none(), GW.guest.length, holds().length], [4, 0, '', 0, 1], JSON.stringify(j)); assert.match(j.results[0].reason, /붙어 볼 수 있는 대상이 없어졌습니다.*남은 대상의 행만 다시 가져오세요/);
  edgeUp(); GW.allow = (_v, _u, p) => p === 'Right#2'; await apply(file('Wrong#1')); await sleep(4); await apply(csv(own('vcA-g1', U, 'Right#2', VM()))); j = await run(); whole(j); assert.deepEqual([j.ok, none(), GW.guest.length], [1, '', 1], JSON.stringify(j));
  // 남은 대상만 다시 가져오면 미리보기가 확인 없이 넣는다고 말하고, 그대로 넣는다
  await sleep(4); const p = await plan(csv(...EDGES.map((n) => own(n, U, 'Right#2')))); assert.deepEqual([...new Set(p.rows.map((r) => r.first))], ['direct']); const w = await apply(csv(...EDGES.map((n) => own(n, U, 'Right#2')))); assert.deepEqual([w.held, w.direct], [0, 3], w.reason); assert.equal(raw('e1').password, 'Right#2');
});

test('P1 체크하지 않은 ‘확인 필요’ 행을 빼고 적용해도 같다 — 미리보기가 ‘확인한 뒤’ 라고 한 엣지 서버는 대기에 남는다', async () => {
  edgeUp(); (await import('../src/datacenter/store.js')).setVcenterDatacenter('vcB', 'dca'); world([['vcA'], ['vcB', 'pending'], ['vcK']], [vm('vcA', 1)]); const buf = csv(own('vcA-g1', U, 'P#1', VM()), ...EDGES.map((n) => own(n, U, 'P#1'))); const p = await plan(buf); const ask = p.rows.filter((r) => r.verdict === 'confirm'); assert.equal(ask.length, 1, '다른 vCenter 의 목록을 못 받아 묻는다');
  const r = await apply(buf, { ack: [] }); assert.deepEqual([r.held, r.direct], [3, 0], r.reason); const j = await run(); assert.deepEqual([j.held, none()], [3, ''], JSON.stringify(j));
});

/* ── P2 미리보기가 같은 파일의 전용 계정을 뺀다 ───────────────── */

test('P2 묶음에서 켜진 한 대가 같은 파일의 전용 계정으로 빠지면 — 미리보기가 ‘확인하지 않고 바로 저장합니다’ 라고 말하고, 말한 대로 저장한다', async () => {
  const up = () => { reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2, { powerState: 'POWERED_OFF' }), vm('vcA', 3, { powerState: 'POWERED_OFF' })]); }; const row = async (buf) => PLAN.publicRow((await plan(buf)).rows.find((r) => r.scope === 'group'));
  up(); let g = await row(csv(group('vCenter A', 'gmon', 'Grp#1'))); assert.deepEqual([g.first, /한 대 먼저 확인합니다/.test(g.reason)], ['check', true], g.reason);
  up(); const buf = csv(own('vcA-g1', 'mon', 'Own#1', VM()), group('vCenter A', 'gmon', 'Grp#1')); g = await row(buf); assert.deepEqual([g.first, /확인하지 않고 바로 저장합니다/.test(g.reason), g.n], ['direct', true, 3], g.reason); const p = await plan(buf); assert.equal(p.holdsNeeded, 0); const r = await apply(buf); assert.deepEqual([r.held, r.direct], [0, 1], r.reason);
  // 전용 계정이 확인을 기다리는 것(도메인)이면 묶음도 함께 기다린다 — 그 한 대에 전용 계정이 들어갈지 아직 모른다
  up(); const dom = csv(own('vcA-g1', U, 'Own#1', VM()), group('vCenter A', 'gmon', 'Grp#1')); g = await row(dom); assert.equal(g.first, 'check', g.reason); const d = await apply(dom); assert.deepEqual([d.held, d.direct], [2, 0], d.reason);
});

/* ── P3 · R5W-2 ──────────────────────────────────────────────── */

test('P3 도메인 칸의 글자가 도메인이 아니면(칸이 밀린 비밀번호) 미리보기의 계정 칸에 싣지 않는다', async () => {
  reset(); mk('p0'); mk('p1', { os: 'windows', username: 'Administrator' }); const p = await plan(csv(own('p1', 'svc', 'x', { kind: 'bm-windows', auth: 'domain', domain: 'Pw#19x!' }))); const r = PLAN.publicRow(p.rows[0]); assert.deepEqual([r.verdict, r.code], ['skip', 'bad-domain'], r.reason); assert.ok(!JSON.stringify(PLAN.publicRow(p.rows[0])).includes('Pw#19x!'), JSON.stringify(r)); assert.equal(r.who, '(표시하지 않음)');
});

test('R5W-2 대기 자리 — ‘새로 넣음’ 만으로 모자란 때와 ‘확인 필요’ 를 체크하면 모자란 때를 가른다', async () => {
  reset(); mk('h0'); approve('h0'); assert.equal(A.putImport({ holds: Array.from({ length: 499 }, (_, i) => ({ place: `g:bm|dca|bm-linux|f${i}`, info: { corpName: 'x', kindName: 'k', scope: 'group', group: `f${i}`, who: 'w' }, item: { place: `g:bm|dca|bm-linux|f${i}`, scope: 'group', corp: 'dca', kind: 'bm-linux', base: 'bm-linux', family: 'bm', groupId: `f${i}`, input: { auth: 'password', username: 'w', password: 'P#1' }, servers: [], phase: 'save' } })), record: { file: 'x', total: 1, kinds: [], counts: {} } }, { by: 'own' }).ok, true);
  let p = await plan(csv(own('h0', U, 'P#1'), all('mon', 'All#1', '폴란드'))); assert.deepEqual(await APPLY.holdLimit(p), { code: 'too-many', need: 2, room: 1, asks: true }); mk('h1'); p = await plan(csv(own('h0', U, 'P#1'), own('h1', 'adm@corp.example', 'P#2'))); assert.deepEqual(await APPLY.holdLimit(p), { code: 'too-many', need: 2, room: 1 }, '둘 다 새로 넣음이다');
});

/* ── 변이가 살아남은 자리 ─────────────────────────────────────── */

test('P1 묶음 계정도 같다 — 확인하기로 한 묶음에서 켜진 VM 이 모두 꺼지면 로그인 없이 저장하지 않는다', async () => {
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2, { powerState: 'POWERED_OFF' })]); assert.equal((await apply(csv(group('vCenter A', 'gmon', 'Grp#1')))).held, 1);
  world([['vcA'], ['vcK']], [vm('vcA', 1, { powerState: 'POWERED_OFF' }), vm('vcA', 2, { powerState: 'POWERED_OFF' })]); const j = await run(); whole(j); assert.deepEqual([j.held, j.unverified, j.ok, GW.guest.length, holds().length], [1, 0, 0, 0, 1], JSON.stringify(j)); assert.match(j.results[0].reason, /붙어 볼 수 있는 대상이 없어졌습니다/);
});

test('ENG-2 승인 단계도 같다 — 저장은 확인됐는데 승인하러 간 서버가 답 없이 끊으면 그 한 대에서 멈춘다', async () => {
  reset(); H.cut = true; H.ok = () => H.seen.length === 1; for (let i = 0; i < 4; i += 1) mk(`q${i}`, { vcenterId: 'vcK' }); await apply(csv(all('mon', 'All#1'))); const j = await run(); whole(j);
  assert.equal(H.seen.length, 2, `저장할 때 한 번 · 승인할 때 한 번 — ${H.seen.join()}`); assert.equal(hold().rejected, false); assert.ok(j.results.some((x) => /승인은 하지 않았습니다 — 비밀번호를 보낸 뒤 맞는지 답을 받지 못했습니다/.test(x.reason)), JSON.stringify(j.results));
});

test('다시 시작한 뒤 거부된 파일을 그대로 다시 올려도 거부의 기억이 이어진다 — 대기를 새것으로 바꾸기 전에 되짚는다', async () => {
  reset(); H.ok = () => false; for (const n of ['v0', 'v1', 'v2']) { mk(n); await apply(csv(own(n, U, 'Wrong#1'))); await run(); await sleep(4); } assert.deepEqual([H.seen.length, holds().filter((h) => h.rejected).length], [3, 3]);
  K._resetAttemptsForTest(); await apply(csv(...['v0', 'v1', 'v2'].map((n) => own(n, U, 'Wrong#1')))); assert.equal((await can()).blocked, 3); const s = await JOB.startTest({ by: 'own' }); assert.deepEqual([s.ok, H.seen.length], [false, 3], '같은 틀린 값이 네 번째로 나갔다');
});

test('되짚기 — 목록의 차례가 아니라 가져온 때와 거부된 때의 순서로, 옛 값의 뒤늦은 거부는 새 값의 거부로 세지 않는다', () => {
  const key = (p) => K.attemptKey({ auth: 'domain', username: U, password: p }); const old = (at, missAt) => ({ key: key('Old#1'), at, missAt });
  // 옛 값 셋이 거부된 뒤 새 값을 가져왔다 — 목록에는 새것이 먼저 온다
  K._resetAttemptsForTest(); K.replay(() => [{ key: key('New#1'), at: 20, missAt: 0 }, old(1, 10), old(2, 11), old(3, 12)]); assert.deepEqual([K.blockOf(key('New#1')), K.blockOf(key('Old#1'))], ['', 'dead']);
  // 새 값을 가져온 뒤에 옛 값 셋이 거부됐다
  K._resetAttemptsForTest(); K.replay(() => [old(1, 10), old(2, 11), old(3, 12), { key: key('New#1'), at: 5, missAt: 0 }]); assert.deepEqual([K.blockOf(key('New#1')), K.blockOf(key('Old#1'))], ['', 'dead']);
  K._resetAttemptsForTest();
});

test('ENG-3 먼저 붙어 본 대상은 못 읽게 됐고 다른 대상은 주소가 바뀌었다 — 둘을 따로 세고 합은 처음 수다', async () => {
  reset(); const a = vm('vcA', 1); const k = vm('vcK', 1); world([['vcA'], ['vcK']], [a, k]); mk('gone0'); assert.equal((await apply(csv(own(a.name, U, 'Vm#1', VM()), own(k.name, U, 'Vm#1', VM({ corp: '한국' })), own('gone0', U, 'Vm#1')))).held, 3);
  const s = raw('gone0'); assert.equal(BM.saveBmServer({ ...s, host: s.host.replace('127.0', '127.9'), password: '' }).ok, true); GW.hook = async () => { world([['vcA', 'pending'], ['vcK']], [k]); }; const j = await run(); whole(j); assert.deepEqual([j.total, j.ok, j.held, j.skipped], [3, 1, 1, 1], JSON.stringify(j));
});

// 키볼트 단계 3 — 가져오기 ‘한 대 먼저’ 의 셋째 고침(HOLD-1~8 · HOLDV-1~5 · RDV-1 · RDV-2 · WEB3-6 · WEB3V-1~3). 설계 docs/design/key-vault/README.md §12.
//   재는 것은 글자가 아니라 가짜 장비가 받은 로그인과 저장소에 남은 값이다(도구는 _keyvaultImportKit.js).
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import { stripComments } from './_stripComments.js';
import { A, APPLY, BM, CVP, G, GW, H, JOB, K, OPS, POLL, REG, SAN, SR, TG, V, all, apply, approve, at, can, csv, fakeIdrac, group, hold, holds, latch, mk, mkSan, own, plan, quiet, raw, reset, rowOf, rowsNow, run, sleep, sqlFail, until, uses, vm, world } from './_keyvaultImportKit.js';

const U = 'svc@corp.example'; const sent = (pw) => H.seen.filter((x) => x.endsWith(`/${pw}`)).length; const hosts = (pw) => H.seen.filter((x) => x.endsWith(`/${pw}`)).map((x) => x.split(' ')[0]);
const nums = (j) => ({ total: j.total, done: j.done, ok: j.ok, rejected: j.rejected, failed: j.failed, held: j.held, skipped: j.skipped, unverified: j.unverified, edge: j.edge }); const N = (o) => ({ total: 0, done: 0, ok: 0, rejected: 0, failed: 0, held: 0, skipped: 0, unverified: 0, edge: 0, ...o });
const servers = (k, tag, o = {}) => Array.from({ length: k }, (_, i) => { mk(`${tag}${i}`, o); return `${tag}${i}`; }); const file = (xs, pw, user = U, o = {}) => csv(...xs.map((x) => own(x, user, pw, o)));
const fresh = async (fn) => { const w = sleep(3); await w; return fn(); };   // 가져온 때가 같은 밀리초에 겹치지 않게

/* ── A1 묶는 열쇠와 세는 열쇠 ─────────────────────────────────── */

test('A1 열쇠 — 세는 열쇠는 이름이고 묶는 열쇠는 도메인 첫 마디까지다. 같은 도메인의 표기 셋은 한 묶음 · 다른 도메인의 같은 이름은 다른 묶음 · 도메인이 아닌 계정의 묶음은 세는 열쇠 그대로', () => {
  const k = (username, o = {}) => K.attemptKey({ auth: 'password', username, password: 'P#1', ...o }); const same = [k('CORP\\svc'), k('svc@corp.example'), k('corp/svc'), k('SVC@corp'), k('corp.example\\svc'), k('svc', { domain: 'CORP' }), k('svc', { auth: 'domain', domain: 'corp.example' })];
  assert.deepEqual([...new Set(same.map((x) => x.pack))].length, 1, JSON.stringify(same)); assert.deepEqual([...new Set(same.map((x) => x.realm))], ['corp']); assert.deepEqual([k('svc@us.example').key, k('svc@us.example').realm], [k('svc@pl.example').key, 'us']); assert.notEqual(k('svc@us.example').pack, k('svc@pl.example').pack);
  assert.equal(k('root').pack, k('root').key); assert.equal(K.attemptKey({ auth: 'ssh-key', username: 'mon', keyRef: 'k1' }).pack, 'k:mon:k1'); assert.equal(k('svc', { auth: 'domain' }).realm, ''); assert.ok(!JSON.stringify(k('svc@corp.example', { password: 'Secret#7' })).includes('Secret#7'));
});

test('A1 도메인이 다른 같은 이름 · 같은 비밀번호는 따로 확인한다 — 미국 계정이 거부돼도 맞는 폴란드 계정은 저장되고, 미국 서버에는 한 번만 나간다', async () => {
  reset(); const p = servers(2, 'p'); const u = servers(6, 'u', { vcenterId: 'vcK' }); H.ok = (_i, who) => who === 'svc@pl.example'; const r = await apply(csv(...p.map((x) => own(x, 'svc@pl.example', 'Same#1')), ...u.map((x) => own(x, 'svc@us.example', 'Same#1', { corp: '한국' })))); assert.deepEqual([r.held, holds().length], [8, 2], '도메인마다 대기 하나');
  const j = await run(); assert.deepEqual(nums(j), N({ total: 8, done: 8, ok: 2, rejected: 1, skipped: 5 }), JSON.stringify(j.results)); assert.equal(H.seen.filter((x) => x.includes('svc@us.example')).length, 1, '거부된 도메인의 계정이 여러 번 나갔다'); assert.deepEqual([uses('p0'), uses('u0')], ['svc@pl.example/Same#1', 'none']);
});

test('A1 다른 도메인의 거부가 보낸 적 없는 값을 막지 않는다 — 미국 파일 셋이 거부된 뒤에 올린 맞는 폴란드 파일은 나간다', async () => {
  reset(); const p = servers(3, 'p'); const u = servers(6, 'u', { vcenterId: 'vcK' }); H.ok = (_i, who) => who === 'svc@pl.example'; for (const xs of [u.slice(0, 2), u.slice(2, 4), u.slice(4)]) await fresh(() => apply(file(xs, 'Same#1', 'svc@us.example', { corp: '한국' }))); for (let i = 0; i < 3; i += 1) await run(); assert.equal(H.seen.length, 3);
  await fresh(() => apply(file(p, 'Same#1', 'svc@pl.example'))); const j = await run(); assert.deepEqual([j.ok, uses('p0')], [3, 'svc@pl.example/Same#1'], JSON.stringify(j)); await fresh(() => apply(file(u.slice(0, 1), 'Same#1', 'svc@us.example', { corp: '한국' }))); assert.equal((await can()).holds, 0, '폴란드 계정이 통했다고 거부된 미국 값이 풀리지 않는다');
});

/* ── A2 멈춤 ─────────────────────────────────────────────────── */

test('A2 같은 틀린 값을 나눠 올린 파일 넷 — 한 번 누르면 한 대에만 나간다. 나머지 대기는 그대로 남고, 다시 누르면 한 대씩 · 합쳐 세 번에서 멈춘다', async () => {
  reset(); const xs = servers(12, 'w'); H.ok = () => false; for (let i = 0; i < 4; i += 1) await fresh(() => apply(file(xs.slice(i * 3, i * 3 + 3), 'Wrong#1'))); let j = await run(); assert.deepEqual([H.seen.length, nums(j)], [1, N({ total: 12, done: 12, rejected: 1, skipped: 11 })], JSON.stringify(j.results)); assert.ok(['w9', 'w10', 'w11'].map((x) => raw(x).host).includes(hosts('Wrong#1')[0]), '최근에 가져온 대기부터');
  assert.deepEqual(holds().map((h) => h.rejected).filter(Boolean).length, 1, '보내지 않은 대기는 거부된 것이 아니다'); assert.ok(j.results.some((x) => /앞서 거부된 비밀번호라 보내지 않았습니다 — 다시 누르면 다른 한 대에 보냅니다/.test(x.reason)), JSON.stringify(j.results));
  j = await run(); assert.equal(H.seen.length, 2); j = await run(); assert.equal(H.seen.length, 3); const s = await JOB.startTest({ by: 'own' }); assert.deepEqual([s.ok, s.code, H.seen.length], [false, 'nothing', 3], '세 번 거부된 계정이다'); assert.deepEqual([(await can()).holds, (await can()).blocked], [0, 3], '보내지 않은 것은 대상 수로 센다'); assert.match(s.reason, /3건/); assert.match(s.reason, /계정 화면에서/, '푸는 법을 말한다');
});

test('A2 비밀번호가 모두 다른 파일 다섯 — 한 작업에서 그 도메인 이름의 거부는 세 번까지. 다시 눌러 다섯 번까지 가지도 않는다', async () => {
  reset(); const xs = servers(10, 'w'); H.ok = () => false; for (let i = 0; i < 5; i += 1) await fresh(() => apply(file(xs.slice(i * 2, i * 2 + 2), `Wrong#${i + 1}`))); const j = await run(); assert.deepEqual([H.seen.map((x) => x.split('/')[1]), j.done, j.rejected], [['Wrong#5', 'Wrong#4', 'Wrong#3'], 10, 3], JSON.stringify(j)); assert.deepEqual(j.tripped, [U]);
  const s = await JOB.startTest({ by: 'own' }); if (s.ok) await s.finished; assert.equal(H.seen.length, 3, '앞 가져오기의 남은 값이 이어서 나갔다');
});

test('A2 한 파일 안에서는 줄 순서대로다 — 세 번에서 멈출 때 무엇이 나갔는지가 누를 때마다 달라지지 않는다', async () => {
  for (let i = 0; i < 3; i += 1) { reset(); const xs = servers(10, 'w'); H.ok = () => false; await apply(csv(...xs.map((x, n) => own(x, U, `Wrong#${n % 5}`)))); const j = await run(); assert.deepEqual([H.seen.map((x) => x.split('/')[1]), j.done], [['Wrong#0', 'Wrong#1', 'Wrong#2'], 10], JSON.stringify(j.results)); }
});

test('A2 맞게 고친 파일은 앞의 틀린 대기보다 먼저 나간다 — 통하면 저장된다', async () => {
  reset(); const xs = servers(6, 'w'); H.ok = (_i, _u, p) => p === 'Right#1'; await apply(file(xs.slice(0, 2), 'Wrong#1')); await fresh(() => apply(file(xs.slice(2, 4), 'Wrong#2'))); await fresh(() => apply(file(xs.slice(4), 'Right#1'))); const j = await run(); assert.equal(H.seen[0].split('/')[1], 'Right#1'); assert.deepEqual([j.ok, uses('w4'), uses('w5')], [2, `${U}/Right#1`, `${U}/Right#1`], JSON.stringify(j));
});

test('A2 막힌 계정을 푸는 길 — 같은 값으로 어느 서버에서든 로그인이 통하면(가져온 대상이 아니어도) 다시 보낸다. 다른 값의 증거로는 풀리지 않는다', async () => {
  reset(); const xs = servers(9, 'w'); mk('far', { vcenterId: 'vcK' }); let good = () => false; H.ok = (...a) => good(...a); for (let i = 0; i < 3; i += 1) await fresh(() => apply(file(xs.slice(i * 2, i * 2 + 2), 'Lock#1'))); for (let i = 0; i < 3; i += 1) await run(); assert.equal(H.seen.length, 3); await fresh(() => apply(file(xs.slice(6), 'Lock#1'))); assert.deepEqual([(await can()).holds, (await can()).blocked], [0, 3]);
  const put = async (user, password) => { const s = raw('far'); const own0 = await TG.saveTargetAccount({ ref: `bm:${s.id}`, expectAddr: (await rowOf('far')).expectAddr, input: { auth: 'password', username: user, password, ackPassword: true }, verify: true, by: 'own' }); assert.equal(own0.ok, true, own0.reason); V.invalidate(); await sleep(5); };
  good = () => true; await sleep(5); await put(U, 'Other#9'); assert.equal((await can()).holds, 0, '다른 비밀번호가 통한 것은 이 값의 증거가 아니다'); await put('svc@CORP', 'Lock#1'); assert.deepEqual([(await can()).holds, (await can()).blocked], [3, 0], '표기가 달라도 같은 계정 · 같은 값이다'); const j = await run(); assert.deepEqual([j.ok, uses('w6')], [3, `${U}/Lock#1`], JSON.stringify(j));
});

test('A2 도메인이 아닌 같은 계정(중앙 인증)도 같은 길로 풀린다 — 까닭이 말하는 대로 계정 화면에서 한 대가 통하면 다시 보낸다', async () => {
  reset(); const xs = servers(5, 'w'); mk('far', { vcenterId: 'vcK' }); let good = () => false; H.ok = (...a) => good(...a); await apply(file(xs, 'Radius#1', 'svc_net')); await run(); assert.equal(H.seen.length, 3); const s = await JOB.startTest({ by: 'own' }); assert.deepEqual([s.code, (await can()).blocked], ['nothing', 2]); assert.match(s.reason, /계정 화면에서 넣어 로그인이 확인되면 다시 보냅니다/);
  good = () => true; await sleep(5); const w = await TG.saveTargetAccount({ ref: `bm:${raw('far').id}`, expectAddr: (await rowOf('far')).expectAddr, input: { auth: 'password', username: 'svc_net', password: 'Radius#1', ackPassword: true }, verify: true, by: 'own' }); assert.equal(w.ok, true, w.reason); V.invalidate(); assert.deepEqual([(await can()).targets, (await can()).blocked], [2, 0]); assert.equal((await run()).ok, 2);
});

test('A2 풀리는 것은 통한 값뿐이다 — 다른 값의 거부는 남는다', () => {
  K._resetAttemptsForTest(); const k = (password, username = U) => K.attemptKey({ auth: 'domain', username, password }); const a = k('A'); const b = k('B'); K.noteMiss(a, { now: 100 }); K.noteMiss(a, { now: 101 }); K.noteMiss(b, { now: 102 }); assert.deepEqual([K.blockOf(a), K.blockOf(b)], ['tripped', 'tripped']); K.notePass(b, { now: 200 }); assert.deepEqual([K.blockOf(a), K.blockOf(b)], ['dead', ''], '틀린 값이 다시 나갈 수 있다');
  K.noteFresh([a], { now: 300 }); assert.equal(K.blockOf(a), 'dead', '같은 틀린 값을 다시 올려도 풀리지 않는다'); assert.equal(K.blockOf(k('A', 'svc@us.example')), '', '다른 도메인의 값은 보낸 적이 없다'); K._resetAttemptsForTest();
});

test('A2 옛 증거로는 풀리지 않는다 — 거부되기 전에 통한 로그인은 지금 그 값이 맞다는 뜻이 아니다', async () => {
  reset(); mk('far', { vcenterId: 'vcK' }); const xs = servers(8, 'w'); const w = await TG.saveTargetAccount({ ref: `bm:${raw('far').id}`, expectAddr: (await rowOf('far')).expectAddr, input: { auth: 'password', username: U, password: 'Lock#1', ackPassword: true }, verify: true, by: 'own' }); assert.equal(w.ok, true, w.reason); await sleep(5); H.seen = []; H.ok = () => false;
  for (let i = 0; i < 3; i += 1) await fresh(() => apply(file(xs.slice(i * 2, i * 2 + 2), 'Lock#1'))); for (let i = 0; i < 3; i += 1) await run(); assert.equal(H.seen.length, 3); await fresh(() => apply(file(xs.slice(6), 'Lock#1'))); assert.deepEqual([(await can()).holds, (await can()).blocked], [0, 2]); assert.equal(H.seen.length, 3);
});

test('A2 도메인이 달라도 이름이 같으면 거부를 함께 센다 — 아직 거부된 적 없는 새 값에는 한 번의 기회가 있고, 그것도 거부되면 멈춘다', () => {
  K._resetAttemptsForTest(); const k = (dom, password) => K.attemptKey({ auth: 'domain', username: `svc@${dom}.example`, password }); const us = [k('us', 'A'), k('us', 'B')]; const pl = [k('pl', 'C'), k('pl', 'D')]; K.noteFresh([...us, ...pl], { now: 10 }); K.noteMiss(us[0], { now: 20 }); K.noteMiss(us[1], { now: 21 }); assert.deepEqual(pl.map(K.blockOf), ['', '']); assert.equal(K.noteMiss(pl[0], { now: 22 }), true, '합쳐 세 번이다'); assert.equal(K.blockOf(pl[1]), 'tripped'); K._resetAttemptsForTest();
});

test('A2 한 작업의 상한은 이름마다다 — 미국 값 셋이 거부된 작업에서는 폴란드 계정도 보내지 않고, 다음에 누르면 나간다', async () => {
  reset(); const p = servers(2, 'p'); const u = servers(6, 'u', { vcenterId: 'vcK' }); H.ok = (_i, who) => who === 'svc@pl.example'; await apply(file(p, 'Right#1', 'svc@pl.example')); for (let i = 0; i < 3; i += 1) await fresh(() => apply(file(u.slice(i * 2, i * 2 + 2), `Wrong#${i}`, 'svc@us.example', { corp: '한국' })));
  let j = await run(); assert.deepEqual([H.seen.length, H.seen.filter((x) => x.includes('pl.example')).length, j.rejected, j.skipped], [3, 0, 3, 5], JSON.stringify(j)); assert.equal(uses('p0'), 'none'); j = await run(); assert.deepEqual([j.ok, uses('p0'), uses('p1')], [2, 'svc@pl.example/Right#1', 'svc@pl.example/Right#1'], JSON.stringify(j)); assert.equal(H.seen.filter((x) => x.includes('us.example')).length, 3);
});

test('A2 통하면 그 도메인의 수는 처음부터다 — 두 번 거부된 뒤 맞는 값이 통하면, 뒤의 값도 한 대씩은 나간다', async () => {
  reset(); const xs = servers(10, 'w'); H.ok = (_i, _u, p) => p === 'Right#1'; for (const [i, pw] of ['Wrong#4', 'Wrong#3', 'Right#1', 'Wrong#2', 'Wrong#1'].entries()) await fresh(() => apply(file(xs.slice(i * 2, i * 2 + 2), pw))); const j = await run(); assert.deepEqual([...new Set(H.seen.map((x) => x.split('/')[1]))], ['Wrong#1', 'Wrong#2', 'Right#1', 'Wrong#3', 'Wrong#4'], JSON.stringify(j.results)); assert.deepEqual([j.ok, j.rejected, H.seen.length], [2, 4, 6]);
});

/* ── A3 예외 대상과 묶음 ─────────────────────────────────────── */

const VU = (o) => ({ kind: 'vm-linux', ...o });
test('A3 묶음 계정 + 예외 VM 의 전용 계정 — 대상 대기를 먼저 끝내고, 묶음은 예외가 아닌 VM 에 확인한다. 예외 VM 에 묶음 계정이 나가 거부로 굳지 않는다', async () => {
  for (const right of [true, false]) {
    reset(); const vms = [1, 2, 3, 4, 5, 6].map((i) => vm('vcA', i)); world([['vcA'], ['vcK']], vms); GW.allow = (m, u, p) => (/^vm-[12]$/.test(m) ? right && u === U && p === 'Right#1' : u === 'monitor' && p === 'Shared#1'); const r = await apply(csv(group('vCenter A', 'monitor', 'Shared#1'), own('vcA-g1', U, 'Right#1', VU()), own('vcA-g2', U, 'Right#1', VU()))); assert.equal(r.held, 3, r.reason);
    const j = await run(); assert.ok(!GW.guest.some((x) => /^vm-[12] monitor/.test(x)), GW.guest.join()); assert.ok(GW.guest.findIndex((x) => x.includes('monitor')) > GW.guest.findIndex((x) => x.includes(U)), '대상 대기가 먼저다'); assert.deepEqual([j.done, j.failed], [3, 0], JSON.stringify(j.results));
    const at0 = async (i) => { const x = await rowOf(`vcA-g${i}`); return `${x.level}/${x.who}`; }; assert.deepEqual([await at0(1), await at0(3)], right ? [`target/${U}`, 'group/monitor'] : ['group/monitor', 'group/monitor']); assert.equal(holds().filter((h) => h.scope === 'group').length, 0, '묶음 계정은 확인되어 저장됐다');
  }
});

test('A3 묶음이 걸릴 대상이 모두 다른 대기를 기다리면 — 확인 없이 저장하지 않고 대기로 두고 까닭을 말한다', async () => {
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); GW.allow = () => false; await apply(csv(group('vCenter A', 'monitor', 'Shared#1'), own('vcA-g1', U, 'Bad#1', VU()), own('vcA-g2', U, 'Bad#1', VU()))); const j = await run(); assert.deepEqual([GW.guest.length, j.rejected, j.held], [1, 1, 1], JSON.stringify(j.results)); const g = holds().find((h) => h.scope === 'group'); assert.ok(g && !g.rejected); assert.match(g.why, /전용 계정을 기다리는/); assert.equal((await rowOf('vcA-g1')).level, '');
});

test('A3 베어메탈 묶음 — 승인을 기다리는 서버 가운데 다른 대기의 대상은 확인도 승인도 하지 않는다', async () => {
  reset(); const xs = servers(4, 'b', { vcenterId: 'vcK' }); H.ok = (_i, u) => u === 'gmon'; const r = await apply(csv(all('gmon', 'Grp#1'), own('b0', U, 'Bad#1', { corp: '한국' }), own('b1', U, 'Bad#1', { corp: '한국' }))); assert.equal(r.held, 3, r.reason); const j = await run(); assert.deepEqual([j.rejected, j.ok], [1, 1], JSON.stringify(j.results)); const ex = ['b0', 'b1'].map((x) => raw(x).host); assert.ok(!H.seen.some((x) => x.includes('gmon') && ex.some((h) => x.startsWith(`${h} `))), H.seen.join());
  assert.deepEqual(xs.map(uses), ['none', 'none', 'gmon/Grp#1', 'gmon/Grp#1']); assert.match(j.results.map((x) => x.reason).join() + (holds()[0]?.why || ''), /거부/);
});

test('A3 베어메탈 — 걸릴 서버가 모두 전용 계정을 기다리면 묶음도 구분 전체도 저장하지 않고 까닭을 말한다. 남은 서버의 주소가 바뀐 때도 같다', async () => {
  for (const line of [all('gmon', 'Grp#1', '폴란드'), group('vCenter A', 'gmon', 'Grp#1', { kind: 'bm-linux' })]) {
    reset(); const xs = servers(2, 'b'); H.ok = () => false; const r = await apply(csv(line, ...xs.map((x) => own(x, U, 'Bad#1')))); assert.equal(r.held, 3, r.reason); const j = await run(); assert.deepEqual([H.seen.length, j.rejected, j.held], [1, 1, 1], JSON.stringify(j.results)); const g = holds().find((h) => h.scope !== 'many'); assert.ok(g && !g.rejected); assert.match(g.why, /전용 계정을 기다리는/);
  }
  reset(); servers(3, 'b'); H.ok = (_i, u) => u === 'gmon'; assert.equal((await apply(csv(all('gmon', 'Grp#1', '폴란드'), own('b0', U, 'Bad#1'), own('b1', U, 'Bad#1')))).held, 3); assert.equal(BM.saveBmServer({ ...raw('b2'), host: '127.0.7.77' }).ok, true); const j = await run(); assert.deepEqual([H.seen.length, j.rejected, j.held, A.listAccts().length], [1, 1, 1, 0], '확인하지 않은 구분 전체 계정이 저장됐다'); assert.match(holds().find((h) => h.scope === 'all').why, /전용 계정을 기다리는/);
});
test('A3 iDRAC 스캔 대역의 계정도 같다 — 전용 계정을 기다리는 장비에는 보내지 않고, 모두 그런 장비면 기다린다', () => quiet(async () => {
  for (const k of [3, 2]) {
    reset(); const rid = SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }).id; const bs = []; for (let i = 0; i < k; i += 1) { const b = await fakeIdrac(() => (i < 2 ? 'none' : 'Grp#2')); bs.push(b); REG.addServer({ id: `r${i}`, name: `r${i}`, host: b.host, username: 'root', password: 'Rng#0', scanRangeId: rid, datacenterId: 'dca' }); } V.invalidate();
    try {
      const g = (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0]; const r = await apply(csv(group(g.groupId, 'root', 'Grp#2', { kind: 'idrac' }), own('r0', U, 'Bad#1', { kind: 'idrac' }), own('r1', U, 'Bad#1', { kind: 'idrac' }))); assert.equal(r.held, 3, r.reason || JSON.stringify(r)); const j = await run(); assert.ok(!bs.slice(0, 2).some((b) => b.pws.includes('Grp#2')), '예외 장비에 대역 계정이 나갔다'); assert.deepEqual([j.rejected, j.ok, j.held], [1, k - 2, 3 - k], JSON.stringify(j.results));
      if (k === 2) assert.match(holds().find((h) => h.scope === 'group').why, /전용 계정을 기다리는/); else assert.equal(REG.loadRegistryShared().find((s) => s.id === 'r2').password, 'Grp#2');
    } finally { SR.removeScanRanges(rid); }
  }
}));
test('A3 기다리는 동안 묶음 계정이 생기거나 바뀐 것은 대상의 변화가 아니다 — 전용 계정이 생긴 것 · 주소가 바뀐 것만 뺀다', async () => {
  reset(); world([['vcA'], ['vcK']], [1, 2, 3].map((i) => vm('vcA', i))); GW.allow = (_m, u, p) => (u === U && p === 'Right#1') || (u === 'monitor' && p === 'Shared#1'); await apply(csv(...[1, 2, 3].map((i) => own(`vcA-g${i}`, U, 'Right#1', VU())))); const g = await TG.saveGroupAccount({ corp: 'dca', kind: 'vm-linux', groupId: 'vcA|linux', input: { auth: 'password', username: 'monitor', password: 'Shared#1' }, verifyServerId: 'vm:vcA:vm-1', by: 'own' }); assert.equal(g.ok, true, g.reason); assert.equal((await rowOf('vcA-g1')).level, 'group');
  const s3 = await rowOf('vcA-g3'); assert.equal((await TG.saveTargetAccount({ ref: s3.ref, expectAddr: s3.expectAddr, input: { auth: 'password', username: 'else', password: 'Else#1' }, verify: false, by: 'own' })).ok, true); const j = await run(); assert.deepEqual([j.ok, j.skipped], [2, 1], JSON.stringify(j.results)); assert.deepEqual(await Promise.all([1, 2, 3].map(async (i) => (await rowOf(`vcA-g${i}`)).who)), [U, U, 'else']);
});

/* ── A4 못 읽음 ≠ 바뀜 ───────────────────────────────────────── */

test('A4 vCenter 하나의 목록이 비어 있으면 — 읽힌 대상에만 저장하고, 그 VM 은 값과 함께 대기로 남아 돌아온 뒤 이어서 저장된다', async () => {
  reset(); const a = [1, 2].map((i) => vm('vcA', i)); const k = [1, 2, 3].map((i) => vm('vcK', i)); world([['vcA'], ['vcK']], [...a, ...k]); await apply(csv(...a.map((v) => own(v.name, U, 'Right#1', VU())), ...k.map((v) => own(v.name, U, 'Right#1', VU({ corp: '한국' }))))); world([['vcA'], ['vcK', 'unreachable']], a);
  const j = await run(); assert.deepEqual([j.ok, j.held, j.skipped, j.done], [2, 3, 0, 5], JSON.stringify(j.results)); assert.ok(j.results.every((x) => !/바뀌어/.test(x.reason)) && j.results.some((x) => /목록을 아직 받지 못/.test(x.reason)), JSON.stringify(j.results)); assert.deepEqual([holds().length, hold().n, hold().first, hold().rejected], [1, 3, 'vcK-g1', false]); assert.equal(A.openHold(hold().id).item.password, 'Right#1');
  world([['vcA'], ['vcK']], [...a, ...k]); const x = await run(); assert.deepEqual([x.ok, holds().length, (await rowOf('vcK-g3')).who], [3, 0, U], JSON.stringify(x));
});

test('A4 모두 못 읽으면 저장도 지우기도 하지 않는다 · 설정 파일을 못 읽어 계정을 모르는 VM 도 ‘바뀜’ 이 아니다', () => quiet(async () => {
  reset(); const a = [1, 2].map((i) => vm('vcA', i)); world([['vcA'], ['vcK']], a); await apply(csv(...a.map((v) => own(v.name, U, 'Right#1', VU())))); world([['vcA', 'unreachable'], ['vcK']], []); let j = await run(); assert.deepEqual([j.held, j.done, holds().length, hold().n, GW.guest.length], [2, 2, 1, 2, 0], JSON.stringify(j.results)); assert.match(hold().why, /목록을 아직 받지 못했습니다/);
  world([['vcA'], ['vcK']], a); mk('w1'); const mix = await apply(csv(...a.map((v) => own(v.name, U, 'Right#2', VU())), own('w1', U, 'Right#2'))); assert.equal(mix.held, 3); const F = at('gpu-guest.json'); const good = fs.readFileSync(F); fs.writeFileSync(F, '{ 깨짐'); G.gpuGuestSettingsLoadError(); V.invalidate(); j = await run(); assert.deepEqual([j.ok, j.held, j.skipped, hold()?.n], [1, 2, 0, 2], JSON.stringify(j.results)); fs.writeFileSync(F, good); G.gpuGuestSettingsLoadError(); V.invalidate(); j = await run(); assert.deepEqual([j.ok, holds().length], [2, 0], JSON.stringify(j.results));
}));

test('A4 가져올 때부터 저장된 값을 풀지 못하던 장비는 새 값으로 고칠 수 있다 — 영영 ‘못 읽음’ 으로 남지 않는다', () => quiet(async () => {
  reset(); mkSan('s0', '127.0.8.61'); process.env.SECRETS_KEY_LOST = 'true';   // 원래 키를 정말 잃어 새 값으로 다시 넣는 경우
  mkSan('s1', '127.0.8.62'); const F = at('sanswitch-devices.json'); const lose = () => { const x = JSON.parse(fs.readFileSync(F)); for (const d of x.devices || x) if (d.name === 's0') d.password = 'enc$1$aes-128-gcm$14$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAA$AAAA'; fs.writeFileSync(F, JSON.stringify(x)); SAN._resetForTest(); V.invalidate(); }; lose(); assert.equal((await rowOf('s0')).state, 'unknown');
  try {
    const r = await apply(csv(own('s0', 'svc_net', 'New#1', { kind: 'network' }), own('s1', 'svc_net', 'New#1', { kind: 'network' }))); assert.equal(r.held, 2, JSON.stringify(r)); const j = await run(); assert.deepEqual([j.ok, j.held], [2, 0], JSON.stringify(j.results)); assert.equal((await rowOf('s0')).who, 'svc_net');
  } finally { delete process.env.SECRETS_KEY_LOST; }
}));

/* ── A5 지금만 못 붙음 ───────────────────────────────────────── */

test('A5 대상의 닿음 — 지금(now) · 나중(later: vCenter 불통) · 이 포탈은 못 함(never: 꺼진 VM · Tools 멈춤 · 엣지)', async () => {
  reset(); world([['vcA'], ['vcK', 'unreachable']], [vm('vcA', 1), vm('vcA', 2, { powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING' }), vm('vcA', 3, { toolsStatus: 'NOT_RUNNING' }), vm('vcK', 1)]); mk('e1', { agent: 'edge-1' }); mk('d1'); mkSan('n1', '127.0.8.71'); mkSan('n2', '127.0.8.72', { agent: 'edge-1' });
  const rs = await rowsNow(); assert.ok(rs.every((r) => r.canTest === (r.reach === 'now')), JSON.stringify(rs.map((r) => [r.name, r.canTest, r.reach]))); assert.deepEqual(Object.fromEntries(rs.map((r) => [r.name, r.reach])), { 'vcA-g1': 'now', 'vcA-g2': 'never', 'vcA-g3': 'never', 'vcK-g1': 'later', e1: 'never', d1: 'now', n1: 'now', n2: 'never' });
  assert.equal((await V.buildTarget('vm:vcK:vm-1')).reach, 'later'); assert.equal((await V.buildTarget(rs.find((r) => r.name === 'n1').ref)).reach, 'now');
});

test('A5 vCenter 가 닿지 않는 동안 — 확인하지 않은 계정을 저장하지 않고 기다린다. 닿은 뒤 틀린 값은 한 대에서 멈춘다. 꺼진 VM 뿐이면 바로 저장한다', async () => {
  reset(); const vms = [1, 2, 3, 4].map((i) => vm('vcA', i)); world([['vcA', 'unreachable'], ['vcK']], vms); GW.allow = () => false; const f = csv(...vms.map((v) => own(v.name, U, 'Wrong#1', VU()))); const r = await apply(f); assert.deepEqual([r.held, r.direct, holds().length, (await rowOf('vcA-g1')).level], [4, 0, 1, ''], JSON.stringify(r)); let j = await run(); assert.deepEqual([j.held, j.done, GW.guest.length, hold().rejected], [4, 4, 0, false], JSON.stringify(j.results)); assert.match(hold().why, /지금 vCenter 에 닿지 않/);
  world([['vcA'], ['vcK']], vms); j = await run(); assert.deepEqual([j.rejected, GW.guest.length, (await rowOf('vcA-g1')).level], [1, 1, ''], JSON.stringify(j.results));
  reset(); const off = [1, 2].map((i) => vm('vcA', i, { powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING' })); world([['vcA'], ['vcK']], off); const d = await apply(csv(...off.map((v) => own(v.name, U, 'Off#1', VU())))); assert.deepEqual([d.held, d.direct, holds().length, (await rowOf('vcA-g1')).who], [0, 2, 0, U], JSON.stringify(d)); assert.match(d.note, /2건은 꺼져 있거나/);
});

test('A5 닿는 대상과 섞여 있으면 — 닿는 것으로 확인해 모두 저장하고, 닿지 않는 VM 은 ‘확인하지 못함’ 으로 시험 목록에 남아 닿은 뒤 시험한다', async () => {
  reset(); const k = [1, 2].map((i) => vm('vcK', i)); world([['vcA'], ['vcK', 'unreachable']], [vm('vcA', 1), ...k]); await apply(csv(own('vcA-g1', U, 'Right#1', VU()), ...k.map((v) => own(v.name, U, 'Right#1', VU({ corp: '한국' }))))); let j = await run(); assert.deepEqual([j.ok, j.unverified, j.edge, j.done, holds().length, (await rowOf('vcK-g1')).who], [1, 2, 0, 3, 0, U], JSON.stringify(j.results)); assert.match(j.results[0].reason, /지금 vCenter 에 닿지 않아 확인하지 못했습니다/);
  assert.deepEqual([(await can()).targets, (await can()).already.later], [0, 2]); const s = await JOB.startTest({ by: 'own' }); assert.equal(s.code, 'nothing'); assert.match(s.reason, /닿지 않/); world([['vcA'], ['vcK']], [vm('vcA', 1), ...k]); assert.equal((await can()).targets, 2); j = await run(); assert.deepEqual([j.ok, j.total], [2, 2], JSON.stringify(j));
});

test('A5 한 대마다의 VM 계정도 같다 — 닿지 않는 동안 저장된 것은 목록에 남는다 · 묶음 계정은 vCenter 가 닿지 않으면 저장하지 않고 기다린다', async () => {
  reset(); world([['vcA', 'unreachable'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); const r = await apply(csv(own('vcA-g1', 'loc', 'Loc#1', VU()))); assert.equal(r.saved, 1, r.reason); assert.match(r.note, /닿지 않아/); assert.doesNotMatch(r.note, /꺼져 있거나/); assert.equal((await can()).already.later, 1);
  reset(); world([['vcA', 'unreachable'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); GW.allow = () => false; const g = await apply(csv(group('vCenter A', 'monitor', 'Shared#1'))); assert.deepEqual([g.held, g.direct, (await rowOf('vcA-g1')).level], [1, 0, ''], JSON.stringify(g)); let j = await run(); assert.deepEqual([j.held, GW.guest.length, hold().rejected], [1, 0, false], JSON.stringify(j.results)); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); j = await run(); assert.deepEqual([j.rejected, GW.guest.length, (await rowOf('vcA-g1')).level], [1, 1, ''], JSON.stringify(j.results));
});

/* ── A6 · A7 · A8 · A9 ───────────────────────────────────────── */

test('A6 로그인하는 사이 그 대상을 다른 값으로 새로 가져왔으면 — 새 값을 ‘확인됨’ 으로 적지 않고, 그 한 건은 보내지 않음이다', async () => {
  reset(); const xs = servers(3, 'w', { username: 'root', password: 'Old#0' }); H.ok = (_i, u, p) => u === U && p === 'Right#1'; await apply(file(xs, 'Right#1')); let who = ''; H.hook = async (ip) => { who = xs.find((x) => raw(x).host === ip); const b = await apply(csv(own(who, 'root', 'Local#9'))); assert.equal(b.saved, 1, b.reason); }; const j = await run(); const r = await rowOf(who); assert.deepEqual([r.who, r.state, uses(who)], ['root', 'unverified', 'root/Local#9']); assert.deepEqual([j.ok, j.skipped, j.done], [2, 1, 3], JSON.stringify(j.results)); assert.match(j.results[0].reason, /로그인하는 사이/); assert.equal(H.seen.length, 3, '확인은 한 대면 된다');
  reset(); for (let i = 0; i < 3; i += 1) mkSan(`n${i}`, `127.0.8.${81 + i}`); H.ok = (_i, _u, p) => p === 'New#1'; await apply(csv(...[0, 1, 2].map((i) => own(`n${i}`, 'admin', 'New#1', { kind: 'network' })))); H.hook = async (ip) => { who = `n${Number(ip.split('.')[3]) - 81}`; const x = await rowOf(who); const b = await TG.saveTargetAccount({ ref: x.ref, expectAddr: x.expectAddr, input: { auth: 'password', username: 'oper', password: 'New#1' }, verify: false, by: 'own' }); assert.equal(b.ok, true, b.reason); }; await run(); const n = await rowOf(who); assert.deepEqual([n.who, n.state], ['oper', 'unverified'], '이름이 다른 계정이 확인됨이 됐다');
});

test('A6 로그인은 통했는데 그 사이 그 대상의 계정이 바뀐 것은 — iDRAC 도 VM 도 계정의 확인으로 친다. 그 대상에는 넣지 않고, 나머지에는 저장하며 로그인을 더 보내지 않는다', () => quiet(async () => {
  reset(); const b = await fakeIdrac(() => 'Right#1'); const l = latch(); b.slow = l.shut; const add = (id, host) => REG.addServer({ id, name: id, host, username: 'root', password: 'Old#0', datacenterId: 'dca' }); add('i0', b.host); add('i1', 'http://127.0.0.1:1'); V.invalidate(); assert.equal((await apply(csv(...['i0', 'i1'].map((x) => own(x, U, 'Right#1', { kind: 'idrac' }))))).held, 2); const s = await JOB.startTest({ by: 'own' }); await until(() => b.pws.includes('Right#1'), '첫 장비에 로그인'); REG.updateServer('i0', { username: 'root', password: 'Else#1' }); l.open(); let j = await s.finished;
  const pw = (id) => REG.loadRegistryShared().find((x) => x.id === id).password; assert.deepEqual([pw('i0'), pw('i1')], ['Else#1', 'Right#1'], JSON.stringify(j.results)); assert.ok(j.results.some((x) => x.kind === 'changed'), JSON.stringify(j.results)); assert.equal(j.done, 2);
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); let first = ''; GW.hook = async (m) => { first = m; const x = await rowOf(`vcA-g${m.slice(3)}`); assert.equal((await TG.saveTargetAccount({ ref: x.ref, expectAddr: x.expectAddr, input: { auth: 'password', username: 'else', password: 'Else#1' }, verify: false, by: 'own' })).ok, true); }; await apply(csv(...[1, 2].map((i) => own(`vcA-g${i}`, U, 'Right#1', VU())))); j = await run();
  assert.ok(j.results.some((x) => x.kind === 'changed'), JSON.stringify(j.results)); assert.deepEqual([(await rowOf(`vcA-g${first.slice(3)}`)).who, (await rowOf(`vcA-g${first === 'vm-1' ? 2 : 1}`)).who, GW.guest.length], ['else', U, 2]);
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); const mine = async (i, password) => { const x = await rowOf(`vcA-g${i}`); assert.equal((await TG.saveTargetAccount({ ref: x.ref, expectAddr: x.expectAddr, input: { auth: 'password', username: 'else', password }, verify: false, by: 'own' })).ok, true); }; for (const i of [1, 2]) await mine(i, 'Else#1'); await apply(csv(...[1, 2].map((i) => own(`vcA-g${i}`, U, 'Right#1', VU())))); GW.hook = async (m) => { first = m; await mine(m.slice(3), 'Else#2'); }; j = await run();
  assert.ok(j.results.some((x) => x.kind === 'changed'), `계정 이름은 그대로이고 비밀번호만 바뀐 것 — ${JSON.stringify(j.results)}`); assert.deepEqual([(await rowOf(`vcA-g${first.slice(3)}`)).who, (await rowOf(`vcA-g${first === 'vm-1' ? 2 : 1}`)).who], ['else', U]);
}));

test('A7 닿지 않는 첫 대상을 두드리는 사이 다음 후보를 새로 가져왔으면 — 그 대상에는 옛 값을 보내지 않는다', async (t) => {
  // 첫 대상의 접속을 새 가져오기가 끝날 때까지 붙잡는다 — 거부되는 포트(1)로 두면 바쁜 기계에서 그 거부가 새 가져오기보다 먼저 끝나, 다음 후보의 확인이 새 값의 저장보다 앞섰다(확인과 전송 사이에 저장된 것은 keyvaultImportSendGuard.test.js)
  let hit; const knocked = new Promise((r) => { hit = r; }); const socks = []; let released = false; const wall = net.createServer((c) => { c.on('error', () => {}); if (released) c.destroy(); else { socks.push(c); hit(); } }); await new Promise((r) => { wall.listen(0, '0.0.0.0', r); }); t.after(() => { for (const c of socks) c.destroy(); wall.close(); });
  reset(); mk('dead', { port: wall.address().port }); mk('w2'); await apply(file(['dead', 'w2'], 'Wrong#1')); H.ok = (_i, _u, p) => p !== 'Wrong#1'; const p = APPLY.releaseHold(hold().id, { by: 'own' }); await knocked; const b = await apply(file(['w2'], 'Right#2')); assert.equal(b.held, 1, b.reason);
  assert.ok(socks.every((c) => !c.destroyed), '전제 — 첫 대상을 아직 두드리고 있다'); released = true; for (const c of socks) c.destroy(); await p; assert.equal(sent('Wrong#1'), 0, H.seen.join()); assert.deepEqual(H.links, [], '이미 새로 가져온 대상에는 붙어 보지도 않는다(붙은 뒤에 바뀐 것은 전송 직전의 판정이 막는다)');
});

test('A8 만료일 · 메모를 적지 못했으면 — 확인됨으로 세되 결과 줄과 감사로 말한다', () => quiet(async () => {
  reset(); const xs = servers(2, 'w'); await apply(csv(...xs.map((x) => own(x, U, 'Right#1', { expires: '2031-02-03', note: '담당 A' })))); const rel = []; const j = await sqlFail('INSERT ON kv_meta', () => run({ onRelease: (x) => rel.push(x) })); assert.deepEqual([j.ok, j.done, uses('w0')], [2, 2, `${U}/Right#1`], JSON.stringify(j)); assert.ok(j.results.some((x) => x.result === 'ok' && /만료일 · 메모는 적지 못했습니다/.test(x.reason)), JSON.stringify(j.results)); assert.match(rel[0].note, /만료일 · 메모는 적지 못했습니다/); assert.ok(!JSON.stringify([j, rel]).includes('Right#1'));
}));

test('A9 닿지 않아 목록에 남은 대상을 다시 가져오면 — 같은 대상을 두 번 세지도 두 번 보내지도 않는다', async () => {
  reset(); const live = servers(3, 'l'); const dead = servers(2, 'd', { port: 1 }); await apply(file([...live, ...dead], 'New#1')); let j = await run(); if (j.held) j = await run(); assert.equal((await can()).targets, 2); await fresh(() => apply(file([...live, ...dead], 'New#2'))); assert.deepEqual([(await can()).holds, (await can()).targets], [5, 0]); H.seen = []; j = await run(); assert.equal(j.total, 5); assert.deepEqual([j.ok + j.failed, j.done], [5, 5], JSON.stringify(j)); assert.equal(sent('New#2'), 3);
});

/* ── A10 · A11 적용 뒤의 확인과 상한 ─────────────────────────── */

test('A10 미리보기가 ‘확인 뒤 저장’ 이라고 한 묶음이 적용 때 모두 붙을 수 없게 됐으면 — 바로 저장하지 않고 기다린다(닫힌 쪽)', async () => {
  reset(); const vms = [vm('vcA', 1), vm('vcA', 2)]; world([['vcA'], ['vcK']], vms); const p = await plan(csv(...vms.map((v) => own(v.name, U, 'Off#1', VU())))); assert.ok(p.rows.every((r) => r.first)); const off = vms.map((v) => ({ ...v, powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING' }));
  const go = p.rows.map((r) => ({ ...r, first: 'check' })); world([['vcA'], ['vcK']], off); assert.deepEqual((await APPLY.splitFirst(go)).map((x) => x.wait), [true]); assert.deepEqual((await APPLY.splitFirst(p.rows.map((r) => ({ ...r, first: 'direct' })))).map((x) => x.wait), [false]); world([['vcA'], ['vcK']], vms); assert.deepEqual((await APPLY.splitFirst(p.rows.map((r) => ({ ...r, first: 'direct' })))).map((x) => x.wait), [true], '붙을 대상이 생겼으면 확인하고 저장한다');
});

test('A11 대기 하나를 보는 데 전 대상 목록을 만들지 않는다 — 접속 시험 한 번에 전체 목록은 작업에 한 번', async () => {
  reset(); const xs = servers(6, 'w'); for (let i = 0; i < 3; i += 1) await fresh(() => apply(file(xs.slice(i * 2, i * 2 + 2), `P#${i}`, `u${i}@corp.example`))); await can(); const n0 = V.fullReads(); const j = await run(); assert.deepEqual([j.ok, V.fullReads() - n0], [6, 1], JSON.stringify(j)); const b = csv(...xs.map((x, i) => own(x, `v${i}@corp.example`, `Q#${i}`))); const p = await plan(b); const n1 = V.fullReads(); const r = await APPLY.applyImport({ buf: b, fileName: 'a.csv', options: { shared: true, overwrite: true }, planSig: p.planSig, by: 'own' }); assert.deepEqual([r.held, V.fullReads() - n1], [6, 1], '적용은 판정의 한 번뿐');
});

test('A11 상한 — 대기가 모자라면 OTP 앞(dryRun)에서 거절하고, 미리보기에도 남은 자리를 싣는다. 갈아 끼우는 것은 자리를 쓰지 않는다', async () => {
  reset(); const put = (k, tag) => A.putImport({ holds: Array.from({ length: k }, (_, i) => ({ place: `m:${tag}${i}`, info: { scope: 'group', corpName: 'x', kindName: 'x', group: 'g', who: 'w' }, item: { place: `m:${tag}${i}`, scope: 'group', input: { username: 'w', password: 'Fill#1' } } })), record: { file: 'f', total: k, kinds: [], counts: {} } }, { by: 'own' }); assert.equal(put(A.MAX_HOLDS - 1, 'z').ok, true); const xs = servers(3, 'w'); const two = csv(own('w0', 'a@corp.example', 'P#1'), own('w1', 'b@corp.example', 'P#2'));
  const p = await plan(two); assert.deepEqual(await APPLY.holdLimit(p), { code: 'too-many', need: 2, room: 1 }); const d = await APPLY.applyImport({ buf: two, fileName: 'a.csv', options: { shared: true, overwrite: true }, planSig: p.planSig, by: 'own', dryRun: true }); assert.deepEqual([d.ok, d.code, d.status], [false, 'too-many', 409]); assert.match(d.reason, /접속 시험을 끝내거나 대기를 지운 뒤 나눠 올리세요/);
  const one = csv(own('w0', 'a@corp.example', 'P#1')); assert.equal(await APPLY.holdLimit(await plan(one)), null); assert.equal((await apply(one)).held, 1); const again = await plan(one); assert.equal(await APPLY.holdLimit(again), null, '같은 대상을 다시 올리는 것은 갈아 끼우는 것이다'); assert.equal((await apply(one)).ok, true); void xs; A.dropHolds(holds().map((h) => h.id), { by: 'own' });
});

/* ── A12 옛 값으로 돌던 주기 ─────────────────────────────────── */

test('A12 옛 값으로 시작한 주기가 새 값의 정지를 풀지 않는다 — iDRAC · SAN · CVP. 지금 값의 성공은 지금처럼 푼다', () => quiet(async () => {
  reset(); let good = 'Old#0'; const b = await fakeIdrac(() => good); REG.addServer({ id: 'i0', name: 'b0', host: b.host, username: 'root', password: 'Old#0', datacenterId: 'dca' }); const wrong = () => b.pws.filter((x) => x === 'Wrong#1').length; const st = async () => (await rowOf('b0')).state;
  let l = latch(); b.slow = l.shut; let p = POLL.pollNow(); await until(() => b.pws.includes('Old#0'), '주기가 옛 값으로 로그인'); assert.equal((await apply(csv(own('b0', 'root', 'Wrong#1', { kind: 'idrac' })))).saved, 1); await run(); assert.equal(await st(), 'rejected'); l.open(); await p; assert.equal(await st(), 'rejected', '옛 값의 늦은 성공이 새 값의 정지를 풀었다'); const n = wrong(); await POLL.pollNow(); assert.equal(wrong(), n, '거부된 새 값이 또 나갔다'); b.slow = 0; good = 'Wrong#1'; assert.equal((await TG.testRef({ ref: 'idrac:i0' })).ok, true); assert.notEqual(await st(), 'rejected', '지금 값이 통하면 풀린다');
  const S = await import('../src/sanswitch/poller.js'); mkSan('san0', '127.0.8.91'); H.ok = (_i, _u, x) => x === 'San#0'; l = latch(); H.hook = () => l.shut; p = S.pollSanSwitchOnce(); await until(() => sent('San#0') === 1, '주기가 옛 값으로 로그인(SAN)'); assert.equal((await apply(csv(own('san0', 'admin', 'Wrong#2', { kind: 'network' })))).saved, 1); await run(); assert.equal((await rowOf('san0')).state, 'rejected'); l.open(); await p; await sleep(30); assert.equal((await rowOf('san0')).state, 'rejected'); const m = sent('Wrong#2'); await S.pollSanSwitchOnce(); assert.equal(sent('Wrong#2'), m); H.ok = () => true; await S.pollSanSwitchOnce({ manual: true }); assert.notEqual((await rowOf('san0')).state, 'rejected', '지금 값의 수동 수집은 푼다');
  const http = await import('node:http'); const got = []; l = latch(); const s = http.createServer(async (q, res) => { let t = ''; for await (const d of q) t += d; const J = (c, o, h = {}) => { res.writeHead(c, { 'content-type': 'application/json', ...h }); res.end(JSON.stringify(o)); }; if (/authenticate\.do/.test(q.url)) { const x = JSON.parse(t).password; got.push(x); return x === 'Old#0' ? J(200, { sessionId: 'tok' }, { 'set-cookie': 'access_token=tok' }) : J(401, {}); } await l.shut; return /inventory\/devices|Device\/all/.test(q.url) ? J(200, [{ hostname: 'leaf1', serialNumber: 'S1', systemMacAddress: '00:11:22:33:44:55', ipAddress: '10.0.0.1', streamingStatus: 'active', modelName: '7050' }]) : J(404, {}); }); await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
  try { const P = await import('../src/cvp/poller.js'); (await import('../src/cvp/settings.js')).saveSettings({ enabled: true }); CVP.saveServer({ name: 'cv0', host: `http://127.0.0.1:${s.address().port}`, authMode: 'password', username: 'admin', password: 'Old#0', enabled: true, datacenterId: 'dca' }); p = P.pollCvpOnce(); await until(() => got.includes('Old#0'), '주기가 옛 값으로 로그인(CVP)'); assert.equal((await apply(csv(own('cv0', 'admin', 'Wrong#3', { kind: 'network' })))).saved, 1); await run(); assert.equal((await rowOf('cv0')).state, 'rejected'); l.open(); await p; await sleep(30); assert.equal((await rowOf('cv0')).state, 'rejected'); const c = got.filter((x) => x === 'Wrong#3').length; await P.pollCvpOnce(); assert.equal(got.filter((x) => x === 'Wrong#3').length, c); } finally { s.closeAllConnections(); s.close(); }
}));

test('A12 결과용 대상 — 지금 등록된 접속처 · 계정 · 비밀번호의 결과만 다른 자격의 정지를 덮는다. 옛 값의 늦은 거부가 먼저 적혀 있어도 새 값의 거부는 적힌다', async () => {
  reset(); const { idracResultDev } = await import('../src/idrac/authResult.js'); const { idracAuthDev } = await import('../src/idrac/authDev.js'); const { createAuthGuard } = await import('../src/util/authGuard.js'); const guard = createAuthGuard({ file: 'hold3-stops.json' }); const { sanResultDev } = await import('../src/sanswitch/poller.js'); const { credOf, cvpResultDev } = await import('../src/cvp/poller.js');
  REG.addServer({ id: 'i0', name: 'b0', host: 'https://127.0.9.1', username: 'root', password: 'New#1', datacenterId: 'dca' }); const san = mkSan('san0', '127.0.8.92', { password: 'New#1' }); const cv = CVP.saveServer({ name: 'cv0', host: 'http://127.0.9.2', authMode: 'password', username: 'admin', password: 'New#1', enabled: true, datacenterId: 'dca' }); const cid = cv.id || cv.server?.id || CVP.listServers()[0].id;
  for (const [what, cur, dev, read] of [['iDRAC', REG.loadRegistryShared()[0], idracResultDev, idracAuthDev], ['SAN', SAN.getDeviceWithSecret(san), sanResultDev, (d) => d], ['CVP', CVP.getServerWithSecret(cid), cvpResultDev, credOf]]) {
    assert.equal(dev(cur).isCurrent(), true, what); for (const o of [{ password: 'Old#0' }, { username: 'else' }, { host: 'https://127.0.9.9' }, { id: 'zz' }]) assert.equal(dev({ ...cur, ...o }).isCurrent(), false, `${what} ${JSON.stringify(o)}`);
    const old = { ...cur, password: 'Old#0' }; guard.markAuthStopped(cur.id, dev(old), 'x'); guard.markAuthStopped(cur.id, dev(cur), 'x'); assert.ok(guard.authStopFor(read(cur)), `${what}: 지금 값의 거부가 적히지 않아 다음 주기에 또 나간다`); guard.markAuthStopped(cur.id, dev(old), 'x'); guard.clearAuthStop(cur.id, { dev: dev(old) }); assert.ok(guard.authStopFor(read(cur)), `${what}: 옛 값의 결과가 지금 값의 정지를 건드렸다`); guard.clearAuthStop(cur.id, { dev: dev(cur) }); assert.equal(guard.authStopFor(read(cur)), null, what);
  }
});

test('A12 접속 시험이 도는 사이 그 장비의 계정을 바꿨으면 — 옛 값의 늦은 거부가 새 값의 정지를 덮지 않는다', async () => {
  reset(); const { sanAuthGuard, sanResultDev } = await import('../src/sanswitch/poller.js'); const id = mkSan('san0', '127.0.8.93'); const now = () => SAN.getDeviceWithSecret(id); H.ok = () => false; H.hook = async () => { SAN.saveDevice({ ...now(), id, password: 'New#1' }); sanAuthGuard.markAuthStopped(id, sanResultDev(now()), '새 값이 거부됐다'); };
  const r = await TG.testRef({ ref: (await rowOf('san0')).ref }); assert.equal(r.kind, 'auth-rejected', JSON.stringify(r)); assert.equal(now().password, 'New#1'); assert.equal(sent('San#0'), 1); assert.ok(sanAuthGuard.authStopFor(now()), '새 값의 정지가 사라져 다음 주기에 다시 나간다'); sanAuthGuard.clearAuthStop(id);
});

test('A12 정지 기록에 로그인 결과를 적는 자리는 모두 결과용 대상을 넘긴다 — iDRAC · 디스크 점검 · SAN(처리량 · 포트 포함) · CVP(설정 백업 · 지금 보기 포함)', () => {
  const bad = []; let n = 0; const root = new URL('../src/', import.meta.url); for (const dir of ['idrac', 'diskbad', 'sanswitch', 'cvp']) for (const f of fs.readdirSync(new URL(dir, root), { recursive: true }).filter((x) => x.endsWith('.js') && !(dir === 'idrac' && x === 'scanAuth.js'))) {   // scanAuth — 스캔 후보라 등록부의 ‘지금 값’ 이 없다
    for (const [i, line] of stripComments(fs.readFileSync(new URL(`${dir}/${f}`, root), 'utf8')).split('\n').entries()) for (const call of line.split(/(?=\.(?:mark|clear)AuthStop)/).filter((x) => /^\.(?:markAuthStopped|clearAuthStop)\(/.test(x))) { n += 1; if (!/ResultDev\(/.test(call)) bad.push(`${dir}/${f}:${i + 1}`); }
  }
  assert.deepEqual(bad, []); assert.ok(n >= 17, `찾은 자리 ${n}`);
});

/* ── W9 · W10 이름과 기한 ────────────────────────────────────── */

test('W9 대기의 이름은 ‘첫 대상 외 N대’ — 뒤의 가져오기가 첫 대상을 빼면 남은 대상의 이름으로 고쳐 적고, 시험 결과 줄도 같은 이름이다', async () => {
  reset(); const xs = servers(4, 'w'); H.ok = () => false; await apply(file(xs, 'Old#1')); assert.deepEqual([hold().first, hold().n, A.holdName(hold())], ['w0', 4, 'w0 외 3대']); assert.deepEqual(hold().names, ['w0', 'w1', 'w2', 'w3']); await fresh(() => apply(csv(own('w0', 'root', 'Loc#1')))); assert.deepEqual([hold().first, hold().n, hold().names], ['w1', 3, ['w1', 'w2', 'w3']]); const j = await run(); assert.ok(j.results.some((x) => x.name === 'w1 외 2대'), JSON.stringify(j.results)); await fresh(() => apply(csv(own('w1', 'root', 'Loc#1'), own('w2', 'root', 'Loc#1')))); assert.deepEqual([hold().first, hold().n, A.holdName(hold())], ['w3', 1, 'w3']);
});

test('W10 기한이 지나 지운 수를 이력에 남긴다 — 대상 수로 · 정리(purge)와 새 가져오기 어느 쪽이 지웠든 · 저장이 끝난 대기는 세지 않는다', async () => {
  reset(); const xs = servers(5, 'w'); const t0 = Date.now(); await apply(file(xs.slice(0, 3), 'Old#1')); const id1 = hold().importId; await fresh(() => apply(file(xs.slice(3), 'Old#2', 'other@corp.example'))); const line = (id) => A.listImports({ limit: 50 }).find((x) => x.id === id); assert.deepEqual([line(id1).expired, line(id1).counts.held], [0, 3]); const id2 = holds().find((h) => h.importId !== id1).importId;
  assert.equal(A.putImport({ holds: [], refs: [], record: { file: 'n', total: 0, kinds: [], counts: {} } }, { by: 'own', now: t0 + A.HOLD_MS + 60_000 }).ok, true); assert.deepEqual([line(id1).expired, line(id2).expired, holds().length], [3, 2, 0]);
  await apply(file(xs.slice(0, 2), 'Old#3', 'third@corp.example')); const id3 = hold().importId; assert.equal(A.purgeHolds({ now: Date.now() + A.HOLD_MS + 60_000 }).n, 1); assert.deepEqual([line(id3).expired, line(id3).counts.held], [2, 2]);
  await fresh(() => apply(csv(all('gmon', 'Grp#1', '폴란드')))); const h4 = hold(); const { item } = A.openHold(h4.id); assert.equal(A.rewriteHold(h4.id, { place: item.place, scope: 'all', corp: item.corp, kind: item.kind, base: item.base, family: 'bm', servers: item.servers, accountId: 'kv_x', phase: 'approve' }, { by: 'own' }).ok, true); assert.equal(A.purgeHolds({ now: Date.now() + A.HOLD_MS + 60_000 }).n, 1); assert.equal(line(h4.importId).expired, 0, '계정은 저장됐고 승인만 남은 대기다 — 지워진 비밀번호가 없다');
});

void [APPLY, OPS, SR, BM, approve];

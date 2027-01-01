import './_isolateConfig.js';
/**
 * pwrotateUpgrade3141.test.js — v3.141 5차 반증(판 올리기): 앞 판이 만든 저장소 · 회차를 새 규칙이 막다른 길로 몰지 않는가.
 *   ① 짝 표를 한쪽 칸으로 훑지 않는다  ② 단일 비밀번호 회차 — 이 회차가 그 범위에 이미 쓴 값은 다시 받는다  ③ 등록부의 OS 칸이 빈 Windows 서버의 공통 계정
 * 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwup3141', { source: 'live' });
const { O, R, V, X, L, db, C, reset, lin, put, mk, precheck, plan, wave, st, val } = B;
const Reg = await import('../src/bmstor/registry.js');
const KS = await import('../src/bmusage/onboard/keyStore.js');
const REFS = await import('../src/bmusage/onboard/refs.js');
const T = await import('../src/pwrotate/targets.js');
const S = await import('../src/pwrotate/splitShared.js');
const { store } = await import('../src/store.js');
const emptySnap = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

test('① 짝 표의 두 칸을 모두 색인으로 찾는다 — 앞 판의 짝을 옮길 때 쌍마다 표 전체를 훑어, 짝이 1,200쌍을 넘는 저장소를 처음 열면 0.2초 넘게 멈췄다', () => {
  for (const sql of ['UPDATE twins SET cur = 0, at = 1 WHERE cur = 1 AND (key = ? OR other = ?)', 'DELETE FROM twins WHERE key = ? OR other = ?']) {
    const how = db.all(`EXPLAIN QUERY PLAN ${sql}`, 'a', 'a').map((r) => r.detail); assert.ok(how.some((d) => d.includes('idx_twins_other')), how.join(' / ')); assert.ok(!how.some((d) => /^SCAN/.test(d)), how.join(' / '));
  }
});

test('② 두 범위에 같은 값을 쓴 채 열려 있는 앞 판의 단일 비밀번호 회차 — 이 회차가 그 범위에 이미 쓴 값은 받는다(다른 값은 처음 값과 달라 거절하므로, 둘 다 거절하면 어떤 값도 넣을 수 없다) · 새로 쓰는 범위에는 앞 규칙 그대로다', async () => {
  await reset(); const srv = (n, corp) => { const t = lin(n, { key: `vm:${corp}:${n}`, corp }); put(t, { acc: { root: C[0] }, log: [] }); return t; }; const a = srv('one-a', 'vc1'); const b = srv('one-b', 'vc2'); const c = srv('one-c', 'vc3');
  const W1 = 'Tr7!mzQp-Kd1vWx9'; const W2 = 'Hb4#wnRx-Zt2kQy8'; const id = (await mk('단일', [a, b, c], { method: 'single', singleScope: 'corp', pilotCount: 50 })).id; const give = (values) => plan(id, { single: { values } }); const next = (t) => precheck(id, { keys: [t.key] });   // 점검을 통과한 서버의 값을 만든다 — 법인을 하나씩
  await next(a); assert.equal((await give({ vc1: W1 })).ok, true); await next(b); await assert.rejects(give({ vc2: W1 }), (e) => e.code === 'single-same', '전제 — 이 판은 두 범위에 같은 값을 받지 않는다');
  // 앞 판이 vc2 에도 같은 값을 쓰고 남긴 회차 — 회차에는 범위마다 지문이 적혀 있다
  const cfg = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); cfg.singleFps.vc2 = await L.fingerprint(`${id}\nvc2\n${W1}`); db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(cfg), id);
  await assert.rejects(give({ vc2: W2 }), /같은 범위에 처음 넣은 값과 다릅니다/); await assert.rejects(give({ vc3: W1 }), (e) => e.code === 'single-same', '새로 쓰는 범위에는 받지 않는다'); await assert.rejects(give({ vc2: W1, vc3: W1 }), (e) => e.code === 'single-same', '함께 넣어도 새 범위의 것은 본다');
  assert.equal((await give({ vc2: W1 })).ok, true); await next(c); assert.equal((await give({ vc3: W2 })).ok, true); await wave(id); assert.deepEqual([a, b, c].map((t) => st(id, t)[0]), ['changed', 'changed', 'changed']); assert.deepEqual([await val(b, 'root'), await val(c, 'root')], [W1, W2]);
  // 만든 값이 하나도 없으면(모두 버렸다) 앞서 적힌 지문은 아무것도 묶지 않는다 — 이미 쓴 값도 아니다
  await reset(); const d = srv('two-a', 'vc1'); const two = (await mk('단일 2', [d], { method: 'single', singleScope: 'corp', pilotCount: 50 })).id; await precheck(two); const k = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', two).cfg); k.singleFps = { vc1: await L.fingerprint(`${two}\nvc1\n${W1}`) }; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(k), two);
  assert.equal((await plan(two, { single: { values: { vc1: W2 } } })).ok, true);
});

test('③ 등록부의 OS 칸이 빈 Windows 서버 — 이름의 대소문자만 다른 공통 계정을 알아본다(대상 줄의 OS 를 먼저 본다): 나누지 않으면 시작을 막고, 나누면 이 서버만의 비밀번호를 둔다', async () => {
  await reset({ credSync: true }); R._setExecNowForTest(); fs.writeFileSync(`${B.tmp}/vcenters.json`, JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }] })); store.snapshot = { ...emptySnap, source: 'live', hosts: [], vms: [], vcenters: [{ id: 'vc1', status: 'connected', instanceUuid: 'U1' }] };
  const acc = KS.saveAccount({ name: 'win-common', kind: 'local', os: 'windows', username: 'administrator', password: C[0], osAuth: 'password' }, { by: 'a' }); assert.equal(acc.ok, true, acc.reason);
  const ip = '10.7.71.1'; const add = Reg.saveBmServer({ name: 'win-1', host: ip, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vc1', os: '', osAuth: 'password' }); assert.equal(add.ok, true, add.reason); const sid = add.server.id; const raw = () => Reg.listBmServersRaw().find((x) => x.id === sid);
  const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); assert.equal(Reg.setBmServerCredRef(sid, acc.account.id, { expectAddr: addrKey(raw().host, raw().port, raw().username) }).ok, true); await V.setMark(`bm:${sid}`, { kind: 'windows', by: 'alice' });
  const D = await S.splitDeps(); assert.deepEqual([raw().os || '', !!S.splitOf(raw(), ['Administrator'], D), S.splitOf(raw(), ['Administrator'], D, 'windows')?.account, S.splitOf(raw(), ['administrator'], D, 'linux')?.account, S.splitOf({ ...raw(), os: 'windows' }, ['Administrator'], D, 'linux')], ['', false, 'Administrator', 'administrator', null], '대상 줄의 OS 가 먼저 · 모르면 등록부의 칸');
  const rows = (await T.loadTargets('os')).rows.filter((r) => r.key === `bm:${sid}`); assert.deepEqual(rows.map((r) => [r.kind, r.family]), [['bm-windows', 'windows']], '전제'); B.servers.set(ip, { acc: { Administrator: C[0] }, log: [] });
  const id = (await mk('윈도', rows, { pilotCount: 50, accounts: { linuxLogin: ['root'], winLogin: ['Administrator'], root: true, loginSelf: true } })).id; await precheck(id); await plan(id);
  await assert.rejects(wave(id), (e) => e.status === 409 && e.code === 'PW_SHARED'); await wave(id, { splitShared: true }); assert.equal(st(id, rows[0])[0], 'changed');
  const now = REFS.resolveOsAuth(raw(), { feature: 'conn-test', peek: true, ignoreAccountStop: true }); assert.equal(now.password, B.servers.get(ip).acc.Administrator); assert.notEqual(now.password, C[0]); assert.equal(!!REFS.splitOfAccount(raw(), acc.account.id), true);
});

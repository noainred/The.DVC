import './_isolateConfig.js';
/**
 * pwrotateSingle3141.test.js — v3.141 6차 반증 6B-2: 단일 비밀번호 회차에서 ‘이 회차가 그 범위에 이미 쓴 값’ 은 다시 묻지 않는다.
 *   앞 판에서 두 범위(법인 · 종류)에 같은 값을 쓴 채 열려 있는 회차는, 두 범위의 남은 서버가 함께 점검을 통과하면 어떤 값으로도 새 값을 만들 수 없었다
 *   (같은 값 → ‘범위끼리 같은 값’ · 다른 값 → ‘처음 넣은 값과 다릅니다’ · 한쪽만 → ‘이 범위에 넣은 단일 비밀번호가 없습니다’).
 * 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwsg3141'); const { X, L, db, C, lin, put, mk, precheck, plan, wave, st, val } = B;
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => B.reset());

const [V, W, Z] = ['Tr7!mzQp-Kd1vWx9', 'Hb4#wnRx-Zt2kQy8', 'Nc8$ypLm-Gf5rTu3'];
/** 서버 하나 — corp 는 법인 · kind 는 종류. */
const srv = (n, corp, kind = 'vm-linux') => { const t = lin(n, { key: `vm:${corp}:${n}`, corp, kind }); put(t, { acc: { root: C[0] }, log: [] }); return t; };
/** 앞 판(v3.140)이 남긴 회차 — `scopes` 마다 같은 값 V 를 이미 썼다(회차에는 범위마다의 지문만 있다). 첫 범위의 첫 서버만 실제로 만들고, 나머지 범위의 지문은 그 판이 적는 꼴로 적는다. */
const old = async (name, rows, scopes, by) => {
  const id = (await mk(name, rows, { method: 'single', singleScope: by, pilotCount: 50 })).id;
  await precheck(id, { keys: [rows[0].key] }); assert.equal((await plan(id, { single: { values: { [scopes[0]]: V } } })).ok, true);
  const cfg = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); assert.deepEqual(Object.keys(cfg.singleFps), [scopes[0]], '전제 — 범위마다 지문');
  for (const k of scopes.slice(1)) cfg.singleFps[k] = await L.fingerprint(`${id}\n${k}\n${V}`);
  db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(cfg), id); await precheck(id); return id;   // 남은 서버가 한꺼번에 점검을 통과한다
};
/** 새 값 만들기의 답 — 됨이면 서버 수, 아니면 거절의 글. */
const give = async (id, values, more = {}) => { try { const r = await plan(id, { single: { values, ...more } }); return r.ok ? r.servers : [...r.errors, ...r.failures.map((f) => f.issues[0])].join(' / '); } catch (e) { return e.code || e.message; } };
const SAME = '범위끼리 같은 값을 넣었습니다 — 서로 다른 값이어야 합니다';

for (const by of ['corp', 'kind']) test(`앞 판에서 두 범위에 같은 값을 쓴 회차 — 두 범위의 남은 서버가 함께 점검을 통과해도 처음 넣은 값 그대로 만든다(${by === 'corp' ? '법인마다' : '종류마다'})`, async () => {
  const [one, two] = by === 'corp' ? ['vc1', 'vc2'] : ['vm-linux', 'bm-linux']; const at = (n, k) => (by === 'corp' ? srv(n, k) : srv(n, 'vc1', k));
  const rows = [`a-${by}`, `b-${by}`, `c-${by}`, `d-${by}`].map((n, i) => at(n, i < 2 ? one : two)); const id = await old(`단일 ${by}`, rows, [one, two], by);
  assert.match(await give(id, { [one]: V, [two]: W }), /같은 범위에 처음 넣은 값과 다릅니다/); assert.match(await give(id, { [one]: V }), /이 범위에 넣은 단일 비밀번호가 없습니다/);
  assert.equal(await give(id, { [one]: V, [two]: V }), 3, '한 범위에 하나뿐인 답이다 — 받는다');
  await wave(id); assert.deepEqual(rows.map((t) => st(id, t)[0]), Array(4).fill('changed')); for (const t of rows) assert.equal(await val(t, 'root'), V);
});

test('새로 쓰는 범위끼리는 예전대로 — 같은 값이면 거절한다(이미 쓴 범위가 함께 있어도) · 이미 쓴 값을 새 범위에 넣는 것도 거절', async () => {
  const rows = ['vc1', 'vc2', 'vc3', 'vc4'].map((c) => srv(`s-${c}`, c)); rows.push(srv('s-more', 'vc1')); const id = await old('섞임', rows, ['vc1', 'vc2'], 'corp');
  assert.equal(await give(id, { vc1: V, vc2: V, vc3: W, vc4: W }), SAME); assert.equal(await give(id, { vc1: V, vc2: V, vc3: V, vc4: W }), 'single-same');
  assert.equal(await give(id, { vc1: V, vc2: V, vc3: W, vc4: Z }), 4); await wave(id); assert.deepEqual(await Promise.all(rows.map((t) => val(t, 'root'))), [V, V, W, Z, V]);
});

test('만든 값이 하나도 없는 회차는 지문이 남아 있어도 이미 쓴 것이 아니다 — 두 범위에 같은 값이면 거절 · 요청이 ‘이미 썼다’ 고 적어 와도 듣지 않는다', async () => {
  const rows = [srv('x', 'vc1'), srv('y', 'vc2')]; const id = (await mk('빈 회차', rows, { method: 'single', singleScope: 'corp', pilotCount: 50 })).id; await precheck(id);
  assert.equal(await give(id, { vc1: V, vc2: V }), SAME); assert.equal(await give(id, { vc1: V, vc2: V }, { own: new Set(['vc1', 'vc2']) }), SAME);
  const cfg = JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); cfg.singleFps = {}; for (const k of ['vc1', 'vc2']) cfg.singleFps[k] = await L.fingerprint(`${id}\n${k}\n${V}`); db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify(cfg), id);
  assert.equal(await give(id, { vc1: V, vc2: V }), SAME); assert.equal(await give(id, { vc1: V, vc2: W }), 2);
});

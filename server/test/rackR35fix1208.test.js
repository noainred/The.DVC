// 랙 실장도 35회차 R35S-1(낮음 · 그 전부터 — 6회차 `mask.forget` 감사부터 · 33회차가 같은 줄에 기준을 섞음 · 재현) 회귀.
//   기록 지우기(`mask.forget`) 감사 줄의 '주소 n · 태그 n' 이 **요청 중 지금 값이 아닌 것의 수**(시도한 수)였다 — 기록에 이미 없던 값
//   (두 창이 함께 지움 · 같은 목록을 다시 보냄 · API 직접)도 세어, 같은 줄의 합계(실제로 지운 수)와 어긋났다('2건(주소 5 · …)' · '0건(주소 3 · 태그 1 …)').
//   일부만 지움(503 maskPartial) 감사도 같았다. 고침: `maskForget(…, { counts })` 가 종류별 실제 지운 수를 채우고 두 감사 줄이 그 값을 적는다 ·
//   일부만 지움 감사에도 '지금 등록부에 있어 건너뜀' 을 남긴다(성공 줄과 같은 기준).
//   덧붙임(결함 수에 넣지 않음 — 문장부호): 일부만 지움 사유가 안쪽 오류 글(SQLite 영문 — 'database is locked')에 마침표 없이 '잠시 뒤 …' 를 이어 붙였다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr35-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const A = await import(`${S}/audit.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
registry.importServers([{ id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' }]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const lastAudit = () => { const a = A.auditEntriesWithAction('rack.mask.forget'); return { n: a.length, detail: a[a.length - 1]?.detail }; };
const H = (k) => ({ kind: 'h', key: k });
const T = (k) => ({ kind: 't', key: k });
// 지금 등록부 값(건너뜀 대상) — 재료 함수가 정하는 키를 그대로 쓴다(키 모양을 시험이 지어내지 않게)
const CUR_HOST = [...M.currentMaterialSets(M.fleetAndMaterialServers().mat).h][0];

test('전제: 지금 등록부 관리 주소가 재료에 있다', () => {
  assert.ok(typeof CUR_HOST === 'string' && CUR_HOST.length > 0, String(CUR_HOST));
});

test('R35S-1 ① 다섯 개를 골랐는데 기록에 둘만 있으면 — 감사의 주소 수도 2(합계와 같은 기준) · 태그도 실제 지운 수', async () => {
  await R.maskAbsorb(['r35-a.example', 'r35-b.example'], ['R35TAGA']);
  R._flushMaskForTest();
  const before = lastAudit().n;
  const f = await op({ op: 'mask.forget', items: [H('r35-a.example'), H('r35-b.example'), H('r35-x.example'), H('r35-y.example'), H('r35-z.example'), T('R35TAGA'), T('R35TAGQ')] });
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  const seen = (await call('GET /tools/rack/mask-seen', { user: ADMIN })).body;   // 기록은 흡수한 글 그대로가 키다
  assert.ok(!(seen.stale || []).some((x) => x.key === 'R35TAGA' || x.key === 'r35-a.example'), '지웠다');
  const au = lastAudit();
  assert.equal(au.n, before + 1);
  assert.equal(f.body.removed, 3, JSON.stringify(f.body));
  assert.equal(au.detail, '3건(주소 2 · 태그 1 · 원장 시리얼 0) · 지금 등록부 · 원장에 있어 건너뜀 0', '예전 판: 3건(주소 5 · 태그 2 …)');
});

test('R35S-1 ② 같은 목록을 다시 보내면 — 0건(주소 0 · 태그 0) · 지금 등록부 값은 건너뜀으로만', async () => {
  const before = lastAudit().n;
  const f = await op({ op: 'mask.forget', items: [H('r35-a.example'), H('r35-b.example'), T('R35TAGA'), H(CUR_HOST)] });
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  assert.equal(f.body.removed, 0);
  assert.equal(f.body.skippedCurrent, 1);
  const au = lastAudit();
  assert.equal(au.n, before + 1);
  assert.equal(au.detail, '0건(주소 0 · 태그 0 · 원장 시리얼 0) · 지금 등록부 · 원장에 있어 건너뜀 1', '예전 판: 0건(주소 2 · 태그 1 …)');
});

test('R35S-1 ③ 두 창이 같은 값을 함께 지우면 — 두 감사 줄의 주소 수 합 = 실제로 지운 수(한 값을 두 번 세지 않는다)', async () => {
  const keys = ['r35-c1.example', 'r35-c2.example', 'r35-c3.example'];
  await R.maskAbsorb(keys, []);
  R._flushMaskForTest();
  const before = lastAudit().n;
  const [f1, f2] = await Promise.all([op({ op: 'mask.forget', items: keys.map(H) }), op({ op: 'mask.forget', items: keys.map(H) })]);
  assert.equal(f1.statusCode, 200); assert.equal(f2.statusCode, 200);
  assert.equal(f1.body.removed + f2.body.removed, 3);
  const a = A.auditEntriesWithAction('rack.mask.forget').slice(before);
  assert.equal(a.length, 2);
  const hostOf = (d) => Number(/주소 (\d+)/.exec(d)[1]);
  const totalOf = (d) => Number(/^(\d+)건/.exec(d)[1]);
  for (const x of a) assert.equal(hostOf(x.detail), totalOf(x.detail), `한 줄 안에서 같은 기준: ${x.detail}`);
  assert.equal(a.reduce((s, x) => s + hostOf(x.detail), 0), 3, a.map((x) => x.detail).join(' / '));
});

test('R35S-1 ④ 일부만 지움(503 maskPartial) — 감사의 주소 수는 실제 지운 수 · 지금 등록부 값 건너뜀도 남긴다', async () => {
  await R.maskAbsorb(['r35-p.example'], []);
  R._flushMaskForTest();
  const before = lastAudit().n;
  R._faultSerialForgetOnceForTest(new R.MaskUnavailable('원장을 다시 여는 중입니다.'));
  const f = await op({ op: 'mask.forget', items: [H('r35-p.example'), H('r35-gone1.example'), H('r35-gone2.example'), H(CUR_HOST), { kind: 's', key: 'r35serial' }] });
  assert.equal(f.statusCode, 503, JSON.stringify(f.body));
  assert.equal(f.body.code, 'maskPartial');
  assert.equal(f.body.removed, 1);
  const au = lastAudit();
  assert.equal(au.n, before + 1);
  assert.equal(au.detail, '1건(주소 1 · 태그 0 · 원장 시리얼 0 — 원장 시리얼은 지우지 못함) · 지금 등록부에 있어 건너뜀 1', '예전 판: 1건(주소 3 · …)');
});

test('덧붙임 ⑤ 일부만 지움 사유 — 안쪽 오류 글이 마침표 없이 끝나도 문장이 이어 붙지 않는다(이미 있으면 겹치지 않는다)', async () => {
  for (const [inner, want] of [
    [new Error('database is locked'), '— database is locked. 잠시 뒤 원장 시리얼만 다시 지우세요.'],
    [new Error('database is locked  '), '— database is locked. 잠시 뒤'],
    [new R.MaskUnavailable('원장을 다시 여는 중입니다.'), '— 원장을 다시 여는 중입니다. 잠시 뒤'],
    [new Error('멈췄습니다!'), '— 멈췄습니다! 잠시 뒤'],
  ]) {
    await R.maskAbsorb(['r35-q.example'], []);
    R._flushMaskForTest();
    R._faultSerialForgetOnceForTest(inner);
    const f = await op({ op: 'mask.forget', items: [H('r35-q.example'), { kind: 's', key: 'r35serial' }] });
    assert.equal(f.statusCode, 503, JSON.stringify(f.body));
    assert.equal(f.body.code, 'maskPartial');
    assert.ok(f.body.reason.includes(want), f.body.reason);
    assert.ok(!/\.\.|\.\s*\./.test(f.body.reason), `마침표가 겹치지 않는다: ${f.body.reason}`);
  }
});

test('maskForget 단위 — counts 는 종류별로 실제 지운 것만 · 같은 키를 두 번 넣어도 한 번 · 돌려주는 값은 여전히 수', async () => {
  await R.maskAbsorb(['r35-u1.example', 'r35-u2.example'], ['R35TAGU']);
  const counts = { h: 0, t: 0 };
  const n = await R.maskForget([H('r35-u1.example'), H('r35-u1.example'), H('r35-u2.example'), H('r35-none.example'), T('R35TAGU'), T('R35NOPE')], { counts });
  assert.equal(typeof n, 'number');
  assert.equal(n, counts.h + counts.t);
  assert.deepEqual(counts, { h: 2, t: 1 });
  assert.equal(await R.maskForget([H('r35-u2.example')]), 0, 'counts 없이도 그대로');
});

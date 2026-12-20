// 랙 실장도 43회차 R43S-2(S 추정 · 메인 재현 — 낮음 · 6회차 기록 관리 · 가림 집계 도입부터): 가림 재료를 쓰지 못한 503 이 사유와 받는 사람을 틀리게 말했다.
//   ① 관리자만 여는 기록 관리(`mask-seen`) · 가림 집계(`mask-census`)가 조회 계정용 글('…조회 계정에 원장을 보여 줄 수 없습니다 …(계속되면 관리자에게 알리세요)')을 냈다
//   ② 차례 시한 · 기다림 시한도 '가림 재료 기록을 읽지 못해' 로 보였다(재현 — 등록부 3,000대 · 차례 시한 1ms · 관리자 기록 관리 503).
//   고침: 관리자 두 화면은 실제 사유(`adminMaskReason`) · 조회 계정은 사유를 단정하지 않는 고정 글(예외 글을 싣지 않는다).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr43-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = {
    statusCode: 200, headers: {}, body: undefined, text: '',
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.text = JSON.stringify(o); return this; },
    setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end() { return this; }, send(o) { this.text = String(o); return this; },
  };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OP = U('op', 'operator');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
// 등록부 읽기(차례 안 동기 덩어리)가 시한(1ms)보다 길도록 3,000대 — 그 뒤 루프 넘기기에서 시한 타이머가 반드시 돈다
registry.importServers(Array.from({ length: 3000 }, (_, i) => ({ id: `s${i}`, name: `srv-${i}`, host: `https://idrac-${i}.mgmt.example`, username: 'root', password: 'x', serviceTag: `ST${String(i).padStart(6, '0')}`, vcenterId: 'vc-a' })));
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 10)); };

const site = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
const room = (await op({ op: 'room.add', siteId: site, name: 'R' })).body.id;
await op({ op: 'rack.add', roomId: room, rev: 0, rack: { name: 'A1', heightU: 42 } });
// 닫기 훅은 맨 위 `await` 뒤에 건다(앞에 걸면 node:test 가 그 훅을 맨 위 `await` 사이에 먼저 돌린다 — 원장이 닫혔다 다시 열린다)
after(() => { M._setTurnLimitsForTest(); R._closeForTest(); });

async function underDeadline(fn) {
  const hold = setInterval(() => {}, 5);
  const warns = []; const ow = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    M._setTurnLimitsForTest({ runMs: 1, waitMs: 5000 });
    return { r: await fn(), warns };
  } finally { M._setTurnLimitsForTest(); console.warn = ow; await settle(); clearInterval(hold); }
}
const VIEWER_WORDS = /조회 계정|관리자에게/;

test('adminMaskReason — 실제 사유 + 할 일 · 조회 계정 글이 아니다 · 끝의 같은 말을 겹치지 않는다', () => {
  const f = RT._adminMaskReasonForTest;
  const cases = [
    ['가림 재료 차례가 시한을 넘었습니다(잠시 뒤 다시 시도합니다).', '가림 재료 차례가 시한을 넘었습니다. 잠시 뒤 다시 시도하세요.'],
    ['가림 재료 차례를 기다리다 시한을 넘었습니다(잠시 뒤 다시 시도합니다).', '가림 재료 차례를 기다리다 시한을 넘었습니다. 잠시 뒤 다시 시도하세요.'],
    ['가림 재료 기록을 읽지 못했습니다(잠시 뒤 다시 시도합니다).', '가림 재료 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.'],
    ['가림 재료 기록을 읽지 못했습니다.', '가림 재료 기록을 읽지 못했습니다. 잠시 뒤 다시 시도하세요.'],
    ['가림 재료 흡수가 시한을 넘겨 결과를 버렸습니다.', '가림 재료 흡수가 시한을 넘겨 결과를 버렸습니다. 잠시 뒤 다시 시도하세요.'],
    ['  ', '가림 재료 기록을 지금 쓸 수 없습니다. 잠시 뒤 다시 시도하세요.'],
    ['', '가림 재료 기록을 지금 쓸 수 없습니다. 잠시 뒤 다시 시도하세요.'],
  ];
  for (const [msg, want] of cases) assert.equal(f(new R.MaskUnavailable(msg)), want, msg);
  assert.equal(f(null), '가림 재료 기록을 지금 쓸 수 없습니다. 잠시 뒤 다시 시도하세요.');
  for (const [msg] of cases) {
    const got = f(new R.MaskUnavailable(msg));
    assert.doesNotMatch(got, VIEWER_WORDS, msg);
    assert.equal(got.split('잠시 뒤 다시 시도').length - 1, 1, `같은 말 한 번 — ${got}`);
  }
});

test('조회 계정 글 — 사유를 단정하지 않는다(\'읽지 못해\' 아님) · 조회 계정에게 할 일', () => {
  const v = RT._MASK_UNAVAILABLE_REASON_FOR_TEST;
  assert.doesNotMatch(v, /읽지 못/);
  assert.match(v, /조회 계정/);
  assert.match(v, /관리자에게 알리세요/);
});

for (const [name, key, query] of [
  ['기록 관리(mask-seen)', 'GET /tools/rack/mask-seen', {}],
  ['가림 집계(mask-census)', 'GET /tools/rack/mask-census', {}],
]) {
  test(`R43S-2 관리자 ${name} — 차례 시한 503 은 실제 사유(시한)를 말하고 조회 계정 글이 아니다`, async () => {
    const { r, warns } = await underDeadline(() => call(key, { user: ADMIN, query }));
    assert.equal(r.statusCode, 503, `이 시험이 노리는 순서 — 차례가 시한을 넘었다 ${r.text}`);
    assert.equal(r.body.code, 'maskUnavailable');
    assert.ok(warns.some((w) => /놓아 줍니다/.test(w)), '시한 경고');
    assert.match(r.body.reason, /시한을 넘었습니다/);
    assert.doesNotMatch(r.body.reason, VIEWER_WORDS);
    assert.doesNotMatch(r.body.reason, /읽지 못/);
    // 시한을 되돌리면 그대로 열린다
    const ok = await call(key, { user: ADMIN, query });
    assert.equal(ok.statusCode, 200, ok.text);
  });
}

test('R43S-2 조회 계정 전산실 — 같은 시한 503 은 고정 글(예외 글을 싣지 않는다)', async () => {
  const { r } = await underDeadline(() => call('GET /tools/rack/room/:id', { user: OP, params: { id: room } }));
  assert.equal(r.statusCode, 503, r.text);
  assert.equal(r.body.code, 'maskUnavailable');
  assert.equal(r.body.reason, RT._MASK_UNAVAILABLE_REASON_FOR_TEST);
  assert.doesNotMatch(r.text, /시한을 넘었습니다/);
  const ok = await call('GET /tools/rack/room/:id', { user: OP, params: { id: room } });
  assert.equal(ok.statusCode, 200, ok.text);
});

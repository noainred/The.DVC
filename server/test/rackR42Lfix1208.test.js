// 랙 실장도 42회차 R42L-1(L 재현 · 41회차 수정이 만든 것 — 낮음): 원장 시리얼만 고른(또는 주소 · 태그가 모두 지금 값인) 기록 지우기가
//   재료 차례 시한을 넘어 놓인 뒤에도 원장 시리얼 기록을 지웠다 — 라우트는 503 '기록은 지우지 않았습니다' · 감사 0건 · 다시 시도하면 '0건' 이라 실제로 지운 일이 어디에도 남지 않았다.
//   41회차(R41L-1)가 차례 안에 루프 넘기기 · 조각 양보를 넣어 시한 타이머가 낄 수 있게 됐는데, 시한을 보는 곳은 앞 `maskForget` 뿐이었다(지울 주소 · 태그가 없으면 부르지 않음).
//   고침: `serialSeenForget(keys, { alive })` 가 지우기 직전에 본다 · 주소 · 태그를 고르지 않았으면 지금 값 재료를 모으지 않는다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr42l-'));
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
after(() => { M._setTurnLimitsForTest(); R._closeForTest(); });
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
// 등록부 읽기(차례 안 동기 덩어리)가 시한(1ms)보다 길도록 3,000대 — 그 뒤 루프 넘기기에서 시한 타이머가 반드시 돈다(`nextLoopTurn` 은 타이머 단계를 한 번 지난다)
registry.importServers(Array.from({ length: 3000 }, (_, i) => ({ id: `s${i}`, name: `srv-${i}`, host: `https://idrac-${i}.mgmt.example`, username: 'root', password: 'x', serviceTag: `ST${String(i).padStart(6, '0')}`, vcenterId: 'vc-a' })));
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 10)); };

let rev = 0; let placeId = null;
async function makeStaleSerial(serial) {
  if (!placeId) {
    const site = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
    const room = (await op({ op: 'room.add', siteId: site, name: 'R' })).body.id;
    const k = (await op({ op: 'rack.add', roomId: room, rev: 0, rack: { name: 'A1', heightU: 42 } })).body;
    rev = k.rev;
    const p = await op({ op: 'place.add', rackId: k.id, rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'x', serial } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev; placeId = p.body.id;
  } else {
    const p = await op({ op: 'place.update', id: placeId, rev, place: { serial } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  }
  const u = await op({ op: 'place.update', id: placeId, rev, place: { serial: '' } });
  assert.equal(u.statusCode, 200, JSON.stringify(u.body)); rev = u.body.rev;
  const key = (await R.serialSeenStale({ limit: 100 })).stale.map((x) => x.key).find((x) => x.toLowerCase() === serial.toLowerCase());
  assert.ok(key, '지울 후보가 생겼다');
  return key;
}
const staleHas = async (key) => (await R.serialSeenStale({ limit: 100 })).stale.some((x) => x.key === key);
const audits = () => A.auditEntriesWithAction('rack.mask.forget').length;

test('serialSeenForget — alive 가 거짓이면 지우지 않고 던진다 · 참이면 지운다', async () => {
  const key = await makeStaleSerial('WRONGSERA1');
  await assert.rejects(R.serialSeenForget([key], { alive: () => false }), (e) => e instanceof R.MaskUnavailable && /시한/.test(e.message));
  assert.equal(await staleHas(key), true, '지우지 않았다');
  const r = await R.serialSeenForget([key], { alive: () => true });
  assert.deepEqual(r, { removed: 1, skippedCurrent: 0 });
  assert.equal(await staleHas(key), false);
});

for (const [name, items] of [
  ['원장 시리얼만', (key) => [{ kind: 's', key }]],
  ['지금 값 주소 + 원장 시리얼', (key) => [{ kind: 'h', key: 'https://idrac-7.mgmt.example' }, { kind: 's', key }]],
  ['지금 값이 아닌 주소 + 원장 시리얼(앞 maskForget 이 보는 갈래 — 예전부터 맞았다)', (key) => [{ kind: 'h', key: 'gone-r42.example' }, { kind: 's', key }]],
]) {
  test(`R42L-1 놓인 차례는 원장 시리얼을 지우지 않는다 — ${name}(503 이면 기록 그대로 · 감사 0)`, async () => {
    const key = await makeStaleSerial(`WRONGSER${name.length}`);
    await R.maskAbsorb(['gone-r42.example'], []);
    const a0 = audits();
    const hold = setInterval(() => {}, 5);
    const warns = []; const ow = console.warn; console.warn = (...a) => { warns.push(a.join(' ')); };
    let f;
    try {
      M._setTurnLimitsForTest({ runMs: 1, waitMs: 5000 });
      f = await op({ op: 'mask.forget', items: items(key) });
    } finally { M._setTurnLimitsForTest(); console.warn = ow; }
    await settle();   // 놓인 차례가 끝까지 돌게
    clearInterval(hold);
    assert.equal(f.statusCode, 503, `이 시험이 노리는 순서 — 차례가 시한을 넘었다 ${JSON.stringify(f.body)}`);
    assert.match(String(f.body?.error || f.body?.message || JSON.stringify(f.body)), /지우지 않았습니다/);
    assert.ok(warns.some((w) => /놓아 줍니다/.test(w)), '시한 경고');
    assert.equal(await staleHas(key), true, '응답이 지우지 않았다고 했으니 기록은 그대로');
    assert.equal(audits() - a0, 0, '감사 없음 — 지운 것이 없다');
    assert.equal((await R.maskState()).hosts.has('gone-r42.example'), true, '주소 기록도 그대로');
    // 시한을 되돌리면 그대로 지워진다(감사 1)
    const ok = await op({ op: 'mask.forget', items: items(key) });
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
    assert.equal(await staleHas(key), false);
    assert.equal(audits() - a0, 1);
  });
}

test('R42L-1 주소 · 태그를 고르지 않은 기록 지우기는 지금 값 재료를 모으지 않는다 · 고르면 한 번(조각)', async () => {
  const key = await makeStaleSerial('WRONGSERC3');
  const p0 = M._materialPassesForTest();
  const r1 = await op({ op: 'mask.forget', items: [{ kind: 's', key }] });
  assert.equal(r1.statusCode, 200, JSON.stringify(r1.body));
  const p1 = M._materialPassesForTest();
  assert.deepEqual({ sync: p1.sync - p0.sync, async: p1.async - p0.async }, { sync: 0, async: 0 }, '시리얼만 — 모으지 않음');
  const r2 = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'https://idrac-7.mgmt.example' }] });
  assert.equal(r2.statusCode, 200, JSON.stringify(r2.body));
  assert.equal(r2.body.skippedCurrent, 1, '지금 값은 건너뜀(모은 재료로 판정)');
  const p2 = M._materialPassesForTest();
  assert.deepEqual({ sync: p2.sync - p1.sync, async: p2.async - p1.async }, { sync: 0, async: 1 }, '주소를 고르면 조각으로 한 번');
});

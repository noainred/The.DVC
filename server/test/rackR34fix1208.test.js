// 랙 실장도 34회차 확정분(재현) 회귀 — 서버 쪽.
//   R34S-2(낮음 · 33회차 수정이 만든 것): 기록 관리 목록(GET mask-seen)은 주소 · 태그(상한 1,000)와 원장 시리얼(상한 1,000)을 **따로** 싣는데
//     지우기(mask.forget)는 두 묶음을 **합쳐** 1,000개로 막았다 — 합이 1,000건을 넘는 동안 화면의 '보이는 것 모두 고르기' → 지우기가 늘 400 이었다(S 에이전트 재현 —
//     주소 700 · 시리얼 600 → 400 '지울 값을 1~1000개 고르세요.'). 고침: 상한을 종류 묶음마다 따로 센다(주소 · 태그 1,000 · 원장 시리얼 1,000).
//   (R34S-1 — 일부만 지움 503 maskPartial 이 화면에서 '업그레이드 중' 으로 보이던 것 — 은 웹 판정이라 `web/src/views/tools/rackViewR34fix1208.test.jsx`.)
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr34-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const A = await import(`${S}/audit.js`);
const V = await import('../../web/src/views/tools/rackView.js');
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
const seen = () => call('GET /tools/rack/mask-seen', { user: ADMIN });

async function fill(nHost, nSerial) {
  await R.maskAbsorb(Array.from({ length: nHost }, (_, i) => `gone-${String(i).padStart(4, '0')}.mgmt.example`), []);
  R._flushMaskForTest();
  const db = await R.openRackDb();
  const ins = db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)');
  db.exec('BEGIN'); for (let i = 0; i < nSerial; i += 1) ins.run('kr', `typo${String(i).padStart(4, '0')}`); db.exec('COMMIT');
}

test('R34S-2 ① 주소 700 · 원장 시리얼 600 — 보이는 것 모두 고르기(웹 순수 함수 그대로) → 지우기 200 · 둘 다 비워진다', async () => {
  await fill(700, 600);
  const s = await seen();
  assert.equal(s.statusCode, 200, JSON.stringify(s.body).slice(0, 300));
  const rows = V.seenRowsOf(s.body);
  assert.equal(rows.length, 1300, '전제: 화면이 1,300행을 보인다');
  const items = V.forgetItemsOf(rows, new Set(rows.map(V.seenKeyOf)));
  assert.equal(items.length, 1300);
  const before = A.auditEntriesWithAction('rack.mask.forget').length;
  const f = await op({ op: 'mask.forget', items });
  assert.equal(f.statusCode, 200, `33회차 판은 400 — ${JSON.stringify(f.body)}`);
  assert.equal(f.body.removed, 1300);
  const a = A.auditEntriesWithAction('rack.mask.forget');
  assert.equal(a.length, before + 1);
  const again = await seen();
  assert.equal(again.body.stale.filter((x) => x.key.startsWith('gone-')).length, 0);
  assert.equal(again.body.serials.stale.filter((x) => x.key.startsWith('typo')).length, 0);
});

test('R34S-2 ② 상한은 묶음마다 — 주소 · 태그 1,000 + 원장 시리얼 1,000 은 받고, 한 묶음이라도 1,001 이면 400(사유에 두 상한)', async () => {
  const h = (n) => Array.from({ length: n }, (_, i) => ({ kind: i % 2 ? 'h' : 't', key: `nope-${i}` }));
  const s = (n) => Array.from({ length: n }, (_, i) => ({ kind: 's', key: `nope${i}` }));
  const both = await op({ op: 'mask.forget', items: [...h(1000), ...s(1000)] });
  assert.equal(both.statusCode, 200, JSON.stringify(both.body));
  assert.equal(both.body.removed, 0);
  for (const items of [[...h(1001)], [...s(1001)], [...h(1001), ...s(1)], [...h(1), ...s(1001)], [...h(1000), ...s(1000), { kind: 's', key: 'x' }], []]) {
    const r = await op({ op: 'mask.forget', items });
    assert.equal(r.statusCode, 400, `${items.length}: ${JSON.stringify(r.body)}`);
    assert.match(r.body.reason, /주소 · 태그 1,000개 · 원장 시리얼 1,000개까지/);
  }
  // 아주 긴 목록도 앞(2 × 상한 + 1)만 보고 400 — 통째로 훑지 않는다
  const huge = Array.from({ length: 50000 }, (_, i) => ({ kind: 's', key: `z${i}` }));
  assert.equal((await op({ op: 'mask.forget', items: huge })).statusCode, 400);
});

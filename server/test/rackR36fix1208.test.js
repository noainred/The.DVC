// 랙 실장도 36회차 확정분(재현 · 모두 낮음 · 그 전부터) 회귀 — 감사 줄이 '한 일' 을 적는가.
//   R36S-1(1차부터): 데이터센터 · 전산실 지우기 감사가 본문 name 을 적었다(`name || b.id`) — 지우기 요청에 다른 이름을 실으면 감사가 지우지 않은 대상을
//     지웠다고 적고 실제로 지운 대상은 어디에도 남지 않았다(S 재현 'Busan DC' 를 지우며 name 'Seoul DC' → 감사 'Seoul DC'). 화면은 이름을 보내지 않아 API 직접일 때만.
//     고침: 지우기는 서버가 확인한 id(랙 · 장비 감사와 같다) · 이름 바꾸기는 저장한 새 이름.
//   R36S-2(6회차부터 · 33회차가 기준을 섞음 · 35회차 R35S-1 이 덜 고침): 기록 지우기에 같은 (종류, 값)을 여러 번 보내면 주소 · 태그 '건너뜀' 은 요청 항목 수로,
//     원장 시리얼은 서로 다른 키로 세어 한 줄 안에서 기준이 섞였다(S 재현 '건너뜀 4' — 실제 2). 고침: `forgetMaterial` 이 처음에 중복을 없앤다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr36-'));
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
const last = (action) => { const a = A.auditEntriesWithAction(action); return { n: a.length, e: a[a.length - 1] }; };
const CUR_HOST = [...M.currentMaterialSets(M.fleetAndMaterialServers().mat).h][0];

test('R36S-1 ① 데이터센터 지우기에 다른 이름을 실어도 — 감사는 실제로 지운 id(본문 name 이 아니다)', async () => {
  const busan = (await op({ op: 'site.add', corpId: 'kr', name: 'Busan DC' })).body.id;
  const seoul = (await op({ op: 'site.add', corpId: 'kr', name: 'Seoul DC' })).body.id;
  assert.ok(busan && seoul && busan !== seoul);
  const before = last('rack.site.remove').n;
  const r = await op({ op: 'site.remove', id: busan, name: 'Seoul DC' });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const a = last('rack.site.remove');
  assert.equal(a.n, before + 1);
  assert.equal(a.e.detail, busan, `예전 판: 'Seoul DC' — ${a.e.detail}`);
  const tree = await call('GET /tools/rack', { user: ADMIN });
  assert.deepEqual(tree.body.sites.map((s) => s.name), ['Seoul DC'], '실제로 지운 것은 Busan');
  // 화면과 같은 꼴(이름 없이)도 id
  const tmpSite = (await op({ op: 'site.add', corpId: 'kr', name: 'Temp DC' })).body.id;
  await op({ op: 'site.remove', id: tmpSite });
  assert.equal(last('rack.site.remove').e.detail, tmpSite);
});

test('R36S-1 ② 전산실 지우기도 같다 · 이름 바꾸기는 저장한 새 이름 · 바뀐 것이 없으면 감사 없음(그대로)', async () => {
  const site = (await op({ op: 'site.add', corpId: 'kr', name: 'Room DC' })).body.id;
  const r1 = (await op({ op: 'room.add', siteId: site, name: '1층' })).body.id;
  const r2 = (await op({ op: 'room.add', siteId: site, name: '2층' })).body.id;
  assert.ok(r1 && r2);
  const rm = await op({ op: 'room.remove', id: r1, name: '2층' });
  assert.equal(rm.statusCode, 200, JSON.stringify(rm.body));
  assert.equal(last('rack.room.remove').e.detail, r1, '예전 판: 2층');
  // 이름 바꾸기 — 저장한 새 이름(정리한 글)
  const rn = await op({ op: 'room.rename', id: r2, name: '  3층  ' });
  assert.equal(rn.statusCode, 200, JSON.stringify(rn.body));
  assert.equal(last('rack.room.rename').e.detail, '3층');
  // 37회차 R37W-1(시험 공백 — W 변이 P6 '`String(b.name)` 원문' 이 살아남음): 데이터센터 이름 바꾸기도 정리가 필요한 이름으로 보내 '저장한 새 이름' 을 고정한다
  const sr = await op({ op: 'site.rename', id: site, name: '  Ｒｏｏｍ DC 2  ' });
  assert.equal(sr.statusCode, 200, JSON.stringify(sr.body));
  assert.equal(last('rack.site.rename').e.detail, 'Room DC 2', '정리 전 원문이 아니라 저장한 이름');
  assert.ok((await call('GET /tools/rack', { user: ADMIN })).body.sites.some((x) => x.id === site && x.name === 'Room DC 2'), '저장한 이름과 감사가 같다');
  const n0 = last('rack.room.rename').n;
  assert.equal((await op({ op: 'room.rename', id: r2, name: '3층' })).body.unchanged, true);
  assert.equal(last('rack.room.rename').n, n0, '바뀐 것이 없는 저장은 감사 없음');
  // 이름 바꾸기에 빈 이름은 400(감사 없음 — 그대로)
  assert.equal((await op({ op: 'site.rename', id: site, name: '' })).statusCode, 400);
});

test('R36S-2 ③ 같은 값을 여러 번 보내도 — 건너뜀 · 지운 수는 서로 다른 값으로(응답 · 감사 둘 다)', async () => {
  await R.maskAbsorb(['r36-dup.example'], ['R36TAGD']);
  R._flushMaskForTest();
  const before = last('rack.mask.forget').n;
  const items = [
    { kind: 'h', key: CUR_HOST }, { kind: 'h', key: CUR_HOST }, { kind: 'h', key: CUR_HOST },
    { kind: 'h', key: 'r36-dup.example' }, { kind: 'h', key: 'r36-dup.example' },
    { kind: 't', key: 'R36TAGD' }, { kind: 't', key: 'R36TAGD' },
    { kind: 's', key: 'r36none' }, { kind: 's', key: 'r36none' },
  ];
  const f = await op({ op: 'mask.forget', items });
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  assert.equal(f.body.removed, 2);
  assert.equal(f.body.skippedCurrent, 1, '예전 판: 3 — 지금 등록부 주소 하나를 세 번 셌다');
  const a = last('rack.mask.forget');
  assert.equal(a.n, before + 1);
  assert.equal(a.e.detail, '2건(주소 1 · 태그 1 · 원장 시리얼 0) · 지금 등록부 · 원장에 있어 건너뜀 1');
});

test('R36S-2 ④ 일부만 지움(503)에서도 — 건너뜀은 서로 다른 값', async () => {
  await R.maskAbsorb(['r36-p.example'], []);
  R._flushMaskForTest();
  R._faultSerialForgetOnceForTest(new R.MaskUnavailable('원장을 다시 여는 중입니다.'));
  const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: CUR_HOST }, { kind: 'h', key: CUR_HOST }, { kind: 'h', key: 'r36-p.example' }, { kind: 'h', key: 'r36-p.example' }, { kind: 's', key: 'r36none' }] });
  assert.equal(f.statusCode, 503, JSON.stringify(f.body));
  assert.equal(f.body.code, 'maskPartial');
  assert.equal(f.body.removed, 1);
  assert.equal(last('rack.mask.forget').e.detail, '1건(주소 1 · 태그 0 · 원장 시리얼 0 — 원장 시리얼은 지우지 못함) · 지금 등록부에 있어 건너뜀 1');
});

test('R36S-2 ⑤ 중복 판정은 (종류, 값) 쌍 — 같은 글자라도 종류가 다르면 따로', async () => {
  await R.maskAbsorb(['SAME36'], ['SAME36']);
  R._flushMaskForTest();
  const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'SAME36' }, { kind: 't', key: 'SAME36' }, { kind: 'h', key: 'SAME36' }] });
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  assert.equal(f.body.removed, 2);
  assert.equal(last('rack.mask.forget').e.detail, '2건(주소 1 · 태그 1 · 원장 시리얼 0) · 지금 등록부 · 원장에 있어 건너뜀 0');
});

// R36W-2(시험 공백 · 35회차 시험이 만든 것 — W 변이 SM6 · SM14 가 살아남음): 일부만 지움 감사의 주소 칸 · 마침표 규칙의 '。' 를 앞 시험이 가리지 못했다
//   (35회차 ④ 는 주소만 지워 주소 = 합계 · ⑤ 는 '。' 로 끝나는 안쪽 글이 없었다).
test('R36W-2 ⑥ 일부만 지움에 주소 · 태그를 함께 지우면 — 감사의 주소 칸은 주소만(합계가 아니다)', async () => {
  await R.maskAbsorb(['r36-pt.example'], ['R36TAGP']);
  R._flushMaskForTest();
  R._faultSerialForgetOnceForTest(new R.MaskUnavailable('원장을 다시 여는 중입니다.'));
  const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'r36-pt.example' }, { kind: 't', key: 'R36TAGP' }, { kind: 's', key: 'r36none' }] });
  assert.equal(f.statusCode, 503, JSON.stringify(f.body));
  assert.equal(f.body.code, 'maskPartial');
  assert.equal(f.body.removed, 2);
  assert.equal(last('rack.mask.forget').e.detail, '2건(주소 1 · 태그 1 · 원장 시리얼 0 — 원장 시리얼은 지우지 못함) · 지금 등록부에 있어 건너뜀 0');
});

test("R36W-2 ⑦ 일부만 지움 사유 — 안쪽 글이 '。' 로 끝나면 마침표를 덧붙이지 않는다", async () => {
  await R.maskAbsorb(['r36-q.example'], []);
  R._flushMaskForTest();
  R._faultSerialForgetOnceForTest(new Error('停止しました。'));
  const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'r36-q.example' }, { kind: 's', key: 'r36none' }] });
  assert.equal(f.statusCode, 503, JSON.stringify(f.body));
  assert.equal(f.body.code, 'maskPartial');
  assert.ok(f.body.reason.includes('— 停止しました。 잠시 뒤 원장 시리얼만 다시 지우세요.'), f.body.reason);
  assert.ok(!f.body.reason.includes('。.'), f.body.reason);
});

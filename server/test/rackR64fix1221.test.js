// 랙 실장도 — 2026-12-21 64회차(63회차 수정분 반증) 수정의 회귀.
//   R64S-1(S 재현 · 메인 재현 · 집계 도입(6회차)부터 · 63회차 R63L-1 이 덜 고친 것): 가림 집계의 주소 재료(가림 색인 · 첫 마디 · 출처)는 집계 처음의 흡수 ·
//          재료 개수는 집계 끝 · 법인 글의 대조 표식은 그 법인을 읽을 때 새로 잡아, 집계 도중 서버 등록 + 그 주소를 적은 이름이 '글 +1 · 주소 가림 +0'(어느 순간에도 없던 수) ·
//          기록 지우기는 가림 수(앞)와 재료 개수(뒤)를 한 응답에 함께 냈다 — 이제 재료는 흡수 하나의 순간(차례 끝 갈고리의 세대 · 개수 · 같은 차례의 색인 · 다 센 뒤 세대 대조)이고
//          법인 글은 그 흡수의 원장 표식으로 대조한다(`censusMaterial` · `censusCorpRead`).
//   65회차 R65L-1: 그 표식 뒤 쓰기가 있었던 법인은 읽기 직전 새 표식으로 대조하고(재료를 다시 흡수하지 않는다) 다 센 뒤 재료 세대를 확인한다 — ③b · R64L-1 · ③e 의 기대값을 그 뜻으로 고쳤다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr64fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, on() {}, socket: { on() {}, destroyed: false } };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OPU = U('op-u', 'operator', ['vc-b']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: 'vc-b', name: 'b', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
dc.addDatacenter({ id: 'us', name: 'US' }); dc.setVcenterDatacenter('vc-b', 'us');
const srv = (n, host, vc = 'vc-b') => ({ name: `s${n}`, username: 'root', password: 'x', serviceTag: `SVR${String(n).padStart(3, '0')}`, vcenterId: vc, id: `q${n}`, host });
// 등록부: kr 서버 하나 · 지울 기록 넷(등록했다가 뺀다 — 기록에 남아 계속 가린다 · 넷째는 kr 글에 적는다)
registry.importServers([srv(1, 'idrac-kr01.mgmt.example', 'vc-a'), srv(11, 'idrac-gone1.mgmt.example'), srv(12, 'idrac-gone2.mgmt.example'), srv(13, 'idrac-gone3.mgmt.example'), srv(14, 'idrac-gone4.mgmt.example', 'vc-a')]);
const op = async (body) => { const r = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.body; };
const ks = (await op({ op: 'site.add', corpId: 'kr', name: 'KS' })).id; const kroom = (await op({ op: 'room.add', siteId: ks, name: 'KR-R' })).id;
const kroom2 = (await op({ op: 'room.add', siteId: ks, name: 'KR-R2' })).id;   // kr 전산실 둘 — 그 사이 양보 틈에 끼운다
let krev = 0; const krk = await op({ op: 'rack.add', roomId: kroom, rev: krev, rack: { name: 'K1', heightU: 42 } }); krev = krk.rev;
krev = (await op({ op: 'place.add', rackId: krk.id, rev: krev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'plain kr' } })).rev;
const GONE4 = 'bmc idrac-gone4.mgmt.example kr';
krev = (await op({ op: 'place.add', rackId: krk.id, rev: krev, place: { face: 'full', uStart: 3, uSize: 1, kind: 'other', label: GONE4 } })).rev;
await op({ op: 'rack.add', roomId: kroom2, rev: 0, rack: { name: 'K2', heightU: 42 } });
const us = (await op({ op: 'site.add', corpId: 'us', name: 'USS' })).id; const uroom = (await op({ op: 'room.add', siteId: us, name: 'US-R' })).id;
let urev = 0; const urk = await op({ op: 'rack.add', roomId: uroom, rev: urev, rack: { name: 'U1', heightU: 42 } }); urev = urk.rev;
const GONE = (n) => `bmc idrac-gone${n}.mgmt.example x`;
for (const n of [1, 2, 3]) urev = (await op({ op: 'place.add', rackId: urk.id, rev: urev, place: { face: 'full', uStart: n * 2, uSize: 1, kind: 'other', label: GONE(n) } })).rev;
for (const n of [11, 12, 13, 14]) registry.removeServer(`q${n}`);
const census = () => call('GET /tools/rack/mask-census', { user: ADMIN });
const viewerLabels = async () => ((await call('GET /tools/rack/room/:id', { user: OPU, params: { id: uroom } })).body?.places || []).map((p) => p.label);
const addUs = async (label, u) => { urev = (await op({ op: 'place.add', rackId: urk.id, rev: urev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label } })).rev; };
const forget = async (n) => {
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  const item = (seen.body?.stale || []).find((x) => (x.key || '').includes(`idrac-gone${n}`));
  assert.ok(item, JSON.stringify(seen.body?.stale));
  await op({ op: 'mask.forget', items: [{ kind: item.kind, key: item.key }] });
};
const hitOf = (c, text) => c.body.samples.find((s) => s.text === text)?.hits || [];
/** 갈고리를 걸고 집계 — `on(corpId, try, where)` 가 한 번 일을 하고 기록을 남긴다. */
async function censusWith(on) {
  const log = [];
  RT._setCensusRoomPauseForTest(async (c, i, w) => { log.push(`${c}:${i}:${w}`); await on(c, i, w); });
  try { return { c: await census(), log }; } finally { RT._setCensusRoomPauseForTest(null); }
}

test('R64S-1 ① 집계 도중 서버 등록 + 그 주소를 다른 법인 이름에 적음 — 그 법인은 새 재료로 다시 센다(글 +1 · 주소 가림 +1 · 재료 수도 그 흡수)', async () => {
  const base = await census(); assert.equal(base.statusCode, 200);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) {   // kr 을 세는 틈 — us 차례 전 · 흡수 뒤
      did = true;
      registry.importServers([srv(2, 'idrac-new9.mgmt.example')]);
      await addUs('bmc idrac-new9.mgmt.example x', 20);
    }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.ok((await viewerLabels()).some((l) => /^bmc masked-[0-9a-f]{12} x$/.test(l)), '조회 계정은 새 주소를 가려 본다');
  const l = c.body.fields.label;
  assert.equal(l.total, base.body.fields.label.total + 1);
  assert.equal(l.addr, base.body.fields.label.addr + 1, `addr ${l.addr} · material.hosts ${c.body.material.hosts}`);   // 63회차 판: addr 그대로(어느 순간에도 없던 수)
  assert.deepEqual(hitOf(c, 'bmc idrac-new9.mgmt.example x'), ['addr']);
  assert.equal(c.body.material.hosts, base.body.material.hosts + 1);   // 재료 수 = 그 글을 센 흡수의 것
  // us 를 다시 읽으려 흡수했더니 재료 세대가 바뀌었다(새 서버) — us 를 그 재료로 읽지 않고 처음 법인부터 새 재료로(kr 도 새 재료로 다시 센다)
  assert.equal(log.filter((x) => x.endsWith(':material')).length, 2, log.join(' '));   // 재료 흡수 = 처음 + us 다시 읽기(그 재료로 다시 센다 — 흡수를 더 하지 않는다)
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 2, log.join(' '));
  assert.ok(!log.includes('us:1:index') && !log.includes('kr:1:index'), log.join(' '));
});

test('R64S-1 ② 집계 도중 기록 지우기(원장 쓰기 없음) — 응답은 지우기 앞 한 순간(가림 수 · 재료 수가 같은 순간 · 다시 읽지 않음)', async () => {
  const before = await census(); assert.equal(before.statusCode, 200);
  assert.deepEqual(hitOf(before, GONE(1)), ['addr']);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) { did = true; await forget(1); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.deepEqual(hitOf(c, GONE(1)), ['addr']);   // 지우기 앞 순간의 가림
  assert.equal(c.body.material.hosts, before.body.material.hosts, '재료 수도 같은 순간(63회차 판은 집계 끝에서 읽어 하나 적었다)');
  assert.ok(!log.some((x) => /:1:/.test(x)), log.join(' '));
  assert.ok((await viewerLabels()).includes(GONE(1)), '조회 계정은 지운 뒤 원문을 본다');
  const after1 = await census();
  assert.deepEqual(hitOf(after1, GONE(1)), []);
  assert.equal(after1.body.material.hosts, before.body.material.hosts - 1);
});

test('R64S-1 ③ 기록 지우기 + 그 법인 쓰기 — 그 법인은 지운 뒤 재료로 다시 센다(가림 없음 · 재료 수도 지운 뒤)', async () => {
  const before = await census();
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) { did = true; await forget(2); await addUs('plain us 3', 30); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.deepEqual(hitOf(c, GONE(2)), []);
  assert.equal(c.body.material.hosts, before.body.material.hosts - 1);
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 2, log.join(' '));   // 재료가 바뀌어 처음 법인부터
});

test('R64S-1 ③b 재료는 그대로 · 그 법인 쓰기만 — 그 법인은 읽기 순간의 글로 센다(처음부터 다시 세지 않는다 · 65회차 R65L-1: 다시 읽지 않고 다 센 뒤 재료 세대 확인)', async () => {
  const before = await census();
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) { did = true; await addUs('plain us 4', 32); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.ok(!log.includes('us:1:index') && log.includes('null:0:final'), log.join(' '));   // 65회차 R65L-1: us 쓰기는 us 읽기 앞에 끝났다 — 읽기 직전 새 표식으로 그 순간의 글 · 다 센 뒤 재료 세대 확인
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 1, log.join(' '));
  assert.ok(!log.some((x) => x.startsWith('kr:1:')), `kr 은 다른 법인 쓰기로 다시 읽지 않는다: ${log.join(' ')}`);   // 64회차 R64L-1(전 법인 번호로 대조하면 다시 읽는다)
  assert.equal(c.body.fields.label.total, before.body.fields.label.total + 1);
  assert.equal(c.body.material.hosts, before.body.material.hosts);
});

test('R64L-1 kr 을 읽는 틈마다 다른 법인(us)만 쓰면 kr 은 다시 읽지 않고 200(전 법인 번호 대조는 503 — L 실측 100ms 간격 4/4)', async () => {
  let wrote = 0; let u = 14;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && w === 'room') { wrote += 1; u += 1; await addUs('plain other', u); }
  });
  assert.equal(c.statusCode, 200, JSON.stringify(c.body).slice(0, 200));
  assert.ok(wrote >= 2, String(wrote));   // kr 전산실 둘 — 틈마다
  assert.ok(!log.some((x) => x.startsWith('kr:1:')), log.join(' '));
  assert.ok(!log.includes('us:1:index'), log.join(' '));   // us 는 다시 읽지 않는다(65회차 R65L-1 — 읽기 직전 새 표식 · 64회차 판은 재료 흡수 표식이라 한 번 다시 읽었다)
});

test('R64S-1 ③e 앞 법인을 읽는 동안 앞 · 뒤 법인 쓰기 — 앞 법인만 다시 읽고(재료는 다시 흡수하지 않음 — 65회차 R65L-1) 뒤 법인은 읽기 순간의 글', async () => {
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) {
      did = true;
      krev = (await op({ op: 'place.add', rackId: krk.id, rev: krev, place: { face: 'full', uStart: 5, uSize: 1, kind: 'other', label: 'plain kr 2' } })).rev;
      await addUs('plain us 6', 36);
    }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.ok(log.includes('kr:1:index'), log.join(' '));   // kr 은 다시(읽기 직전 새 표식 — 두 쓰기 뒤)
  assert.ok(!log.includes('us:1:index'), `us 쓰기는 us 읽기 앞이라 다시 읽지 않는다: ${log.join(' ')}`);
  assert.deepEqual(log.filter((x) => x.endsWith(':material')), ['null:0:material'], log.join(' '));   // 65회차 R65L-1: 다시 읽어도 재료는 처음 흡수 그대로
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 1, log.join(' '));   // 재료는 그대로 — 처음부터 다시 세지 않는다
});

test('R64S-1 ③c 앞 법인 글의 가림과 재료 수가 같은 재료 — 기록 지우기 + 뒤 법인 쓰기면 앞 법인도 지운 뒤 재료로 다시 센다', async () => {
  const before = await census();
  assert.deepEqual(hitOf(before, GONE4), ['addr']);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && i === 0 && w === 'room' && !did) { did = true; await forget(4); await addUs('plain us 5', 34); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.deepEqual(hitOf(c, GONE4), [], '앞 법인(kr)의 가림도 응답 재료 수와 같은 순간(지운 뒤)');
  assert.equal(c.body.material.hosts, before.body.material.hosts - 1);
  assert.equal(log.filter((x) => x === 'kr:0:index').length, 2, log.join(' '));
});

test('R64S-1 ④ 재료를 세는 틈(첫 마디 · 출처)에 기록이 바뀌면 재료부터 다시 — 섞인 재료로 세지 않는다', async () => {
  const before = await census();
  assert.deepEqual(hitOf(before, GONE(3)), ['addr']);
  let did = false;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (w === 'material' && i === 0 && !did) { did = true; await forget(3); }
  });
  assert.equal(c.statusCode, 200); assert.ok(did);
  assert.ok(log.includes('null:1:material'), log.join(' '));   // 세대가 바뀌어 다시
  assert.deepEqual(hitOf(c, GONE(3)), []);
  assert.equal(c.body.material.hosts, before.body.material.hosts - 1);
});

test('R64S-1 ⑤ 재료가 계속 바뀌면 503 + 사유 · 잠금은 풀린다', async () => {
  let n = 40;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (w === 'material') {   // 매번 새 서버를 등록하고 조회 계정 요청 하나(흡수 — 기록 세대가 오른다)
      n += 1; registry.importServers([srv(n, `idrac-churn${n}.mgmt.example`)]);
      assert.equal((await call('GET /tools/rack/room/:id', { user: OPU, params: { id: uroom } })).statusCode, 200);
    }
  });
  assert.equal(c.statusCode, 503, JSON.stringify(c.body));
  assert.equal(c.body.code, 'ledgerBusy');
  assert.match(c.body.reason, /세는 동안 랙 원장이나 가림 재료가 계속 바뀌어/);
  assert.equal(log.filter((x) => x.endsWith(':material')).length, RT.STABLE_TRIES);
  assert.equal((await census()).statusCode, 200);   // 잠금 풀림
});

test('R64S-1 ⑤b 다시 셀 때마다 재료가 바뀌면 처음부터 다시가 STABLE_TRIES 번 · 넘으면 503 + 사유(끝없이 돌지 않는다)', async () => {
  let n = 80; let u = 6;
  const { c, log } = await censusWith(async (corp, i, w) => {
    if (corp === 'kr' && w === 'index') {   // 매 회차 kr 을 읽는 틈(회차마다 한 번) — us 쓰기 + 새 서버 등록(다음 흡수에서 재료가 바뀐다)
      n += 1; u += 2; registry.importServers([srv(n, `idrac-churnb${n}.mgmt.example`)]);
      await addUs('plain churn', u);
    }
  });
  assert.equal(c.statusCode, 503, JSON.stringify(c.body));
  assert.equal(c.body.code, 'ledgerBusy');
  assert.match(c.body.reason, /세는 동안 랙 원장이나 가림 재료가 계속 바뀌어/);
  assert.equal(log.filter((x) => x === 'kr:0:index').length, RT.STABLE_TRIES, log.join(' '));
  assert.equal((await census()).statusCode, 200);   // 잠금 풀림
});

test('R64S-1 배선 — 재료 세대 · 개수는 흡수 차례 끝 갈고리 안에서(흡수가 끝난 뒤 따로 읽지 않는다 · 45회차 기록 관리와 같은 장치)', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const body = src.slice(src.indexOf('async function censusMaterial('), src.indexOf('async function censusCorpRead('));
  assert.match(body, /await absorbFleet\(null, \{[^}]*atEnd: \(\) => \{ at = R\.maskCountsNow\(\); \} \}\);/);
  assert.equal((body.match(/maskCountsNow\(/g) || []).length, 1, '개수는 갈고리 한 곳에서만');
  assert.match(body, /ix\.gen !== at\.gen/);
  assert.match(body, /R\.maskGenNow\(\) !== at\.gen\) continue;/);
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  assert.match(db, /export function maskCountsNow\(\) \{\s*return \{ gen: _matGen, counts: _mat \? maskCountsOf\(_mat\) : null \};\s*\}/, '세대와 개수를 동기 한 덩어리로(사본을 베끼지 않는다)');
});

test('R64S-1 ⑥ 쓰기 · 지우기 없음 — 재료 흡수 한 번 · 다시 읽기 없음 · 재료 수는 기록 관리와 같다', async () => {
  const { c, log } = await censusWith(async () => {});
  assert.equal(c.statusCode, 200);
  assert.deepEqual(log.filter((x) => x.endsWith(':material')), ['null:0:material']);
  assert.ok(!log.some((x) => /:1:/.test(x)), log.join(' '));
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(c.body.material.hosts, seen.body.counts.hosts);
  assert.equal(c.body.material.tags, seen.body.counts.tags);
});

// 랙 실장도 — 2026-12-02 15회차(14회차 확정분 수정의 반증 — 3축 · 결함마다 2관점) 수정의 회귀.
//   X15-1: 관리자 전산실 응답의 상대 위치 글은 양보 **앞**에서(장비 목록과 같은 시점) — 상대 수만 양보하며 센다(`sharedGroups.idsOf` · `totalAsync`).
//   X15-2: 목록은 읽을 법인 전부를 첫 색인 만들기 앞에 캐시에서 지킨다(`viewer.keepAll`) — 여러 법인 범위 계정의 연쇄 다시 만들기.
//   X15-3: 상대 수 셈은 한 걸음 함수(생성기 아님) · X15-4: 라우트가 정말 양보하는지 실측(1ms 타이머) · T15-L1: 쓰기 종류 × 법인 번호 표 ·
//   T15-L2: 자기 점검이 원문 꼴(shapes)까지 대조 + ⓐ(표를 시리얼 읽기 앞에서) 행동 시험 · M15-1: 자리표시 host 는 id 규칙으로.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr15fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const L = await import(`${S}/rack/layout.js`);
after(() => R._closeForTest());
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.text = JSON.stringify(o); return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ABC = U('op-abc', 'operator', ['vc-a', 'vc-b', 'vc-c']); const OP_D = U('op-d', 'operator', ['vc-d']);
const VCS = ['a', 'b', 'c', 'd', 'p'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
for (const [c, v] of [['kr', 'a'], ['us', 'b'], ['c3', 'c'], ['d4', 'd'], ['px', 'p']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
RI.setCollectorServers('ca', 'kr', [{ id: 'ca-0', name: 'ca-0', host: 'esx-0.mgmt.corp.example', serviceTag: 'TAGCA0000', vcenterId: 'vc-a' }]);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const roomOf = (user, room) => call('GET /tools/rack/room/:id', { user, params: { id: room } });
const W = {};
async function corpWith(corp, n, prefix) {
  const site = (await okOp({ op: 'site.add', corpId: corp, name: `S-${corp}` })).id;
  const room = (await okOp({ op: 'room.add', siteId: site, name: `R-${corp}` })).id;
  const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: 'A', heightU: 42 } });
  let rev = k.rev;
  for (let i = 0; i < n; i += 1) rev = (await okOp({ op: 'place.add', rackId: k.id, rev, place: { face: 'full', uStart: i + 1, uSize: 1, kind: 'other', label: `${prefix}${i}`, serial: `${prefix.toUpperCase()}SER${i}0Q` } })).rev;
  W[corp] = { site, room, rack: k.id, rev, u: n };
}
const addPlace = async (corp, place) => {
  const w = W[corp]; w.u += 1;
  const p = await okOp({ op: 'place.add', rackId: w.rack, rev: w.rev, place: { face: 'full', uStart: w.u, uSize: 1, kind: 'other', ...place } });
  w.rev = p.rev; return p.id;
};

test('준비 — 법인 넷(kr · us · c3 · d4) · 장비 수가 같다', async () => {
  for (const [c, p] of [['kr', 'k'], ['us', 'u'], ['c3', 'c'], ['d4', 'd']]) await corpWith(c, 6, p);
});

// ── T15-L1 ──
test('T15-L1: 쓰기 종류 × 원장 번호 표 — 그 법인만(랙 종류는 모든 법인) · 바꾼 것 없는 쓰기 · 실패한 쓰기는 그대로', async () => {
  const rows = [];
  const check = async (name, corp, fn, { all = false, none = false } = {}) => {
    const m = R.ledgerMark();
    const r = await fn();
    const other = corp === 'kr' ? 'us' : 'kr';
    rows.push(name);
    if (none) {
      assert.equal(R.ledgerChanged(m, [corp]), false, `${name}: 그 법인 그대로`);
      assert.equal(R.ledgerChanged(m, null), false, `${name}: 목록도 그대로`);
    } else {
      assert.equal(R.ledgerChanged(m, [corp]), true, `${name}: 그 법인 번호`);
      assert.equal(R.ledgerChanged(m, [other]), all, `${name}: 다른 법인은 ${all ? '함께(전 법인 공용)' : '그대로'}`);
      assert.equal(R.ledgerChanged(m, null), true, `${name}: 목록`);
    }
    return r;
  };
  const site = (await check('site.add', 'kr', () => okOp({ op: 'site.add', corpId: 'kr', name: 'T-S' }))).id;
  await check('site.rename', 'kr', () => okOp({ op: 'site.rename', id: site, name: 'T-S2' }));
  await check('site.rename 같은 이름', 'kr', () => okOp({ op: 'site.rename', id: site, name: 'T-S2' }), { none: true });
  const room = (await check('room.add', 'kr', () => okOp({ op: 'room.add', siteId: site, name: 'T-R' }))).id;
  await check('room.rename', 'kr', () => okOp({ op: 'room.rename', id: room, name: 'T-R2' }));
  await check('room.rename 같은 이름', 'kr', () => okOp({ op: 'room.rename', id: room, name: 'T-R2' }), { none: true });
  const k = await check('rack.add', 'kr', () => okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: 'TA', heightU: 42 } }));
  const k2 = await check('rack.update', 'kr', () => okOp({ op: 'rack.update', id: k.id, rev: k.rev, rack: { name: 'TA2' } }));
  const p = await check('place.add', 'kr', () => okOp({ op: 'place.add', rackId: k.id, rev: k2.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'tp', serial: 'TPSER0001Q' } }));
  const p2 = await check('place.update', 'kr', () => okOp({ op: 'place.update', id: p.id, rev: p.rev, place: { label: 'tp2' } }));
  const p3 = await check('place.update 같은 값', 'kr', () => okOp({ op: 'place.update', id: p.id, rev: p2.rev, place: { label: 'tp2' } }), { none: true });
  await check('낡은 rev(409)', 'kr', async () => { const r = await op({ op: 'place.update', id: p.id, rev: 1, place: { label: 'zz' } }); assert.equal(r.statusCode, 409); }, { none: true });
  const pr = await check('place.remove', 'kr', () => okOp({ op: 'place.remove', id: p.id, rev: p3.rev ?? p2.rev }));
  await check('rack.remove', 'kr', () => okOp({ op: 'rack.remove', id: k.id, rev: pr.rev }));
  await check('room.remove', 'kr', () => okOp({ op: 'room.remove', id: room }));
  await check('site.remove', 'kr', () => okOp({ op: 'site.remove', id: site }));
  await check('없는 전산실(404)', 'kr', async () => { const r = await op({ op: 'room.rename', id: 'deadbeefdeadbeef', name: 'x' }); assert.equal(r.statusCode, 404); }, { none: true });
  const t = await check('type.add', 'kr', () => okOp({ op: 'type.add', name: 'T15', heightU: 42 }), { all: true });
  await check('type.remove', 'kr', () => okOp({ op: 'type.remove', id: t.id }), { all: true });
  const vs = await R.listVersions('us');
  await check('version.restore', 'us', () => okOp({ op: 'version.restore', corpId: 'us', versionId: vs[1].id, expectLatestId: vs[0].id }));
  const vs2 = await R.listVersions('us');
  await check('version.restore(되돌리기 되돌림)', 'us', () => okOp({ op: 'version.restore', corpId: 'us', versionId: vs2[1].id, expectLatestId: vs2[0].id }));
  assert.ok(rows.length >= 20, `행 ${rows.length}`);
  W.us.rev = (await roomOf(ADMIN, W.us.room)).body.rev;
});

// ── T15-L2 ──
test('T15-L2: 표를 시리얼 읽기 **앞**에서 잡는다(ⓐ) — 만드는 도중 놓인 짧은 구분자 시리얼(원문 꼴로만 가린다)도 다음 조회가 가린다 · 자기 점검은 원문 꼴까지 대조', async () => {
  restart(); bumpSnap(); await R.openRackDb();
  await roomOf(OP_A, W.kr.room);   // 캐시 데우기
  // 만들기를 첫 양보에서 멈추게 하려고 캐시를 비우고, 그 법인의 표로 직접 만든다(조회 계정 요청이 쓰는 표와 같은 값)
  M._dropIndexForTest();
  const oldLabel = R.ledgerCorpLabel('kr');
  let release; const gate = new Promise((r) => { release = r; }); let held = false;
  const slow = M.corpSerialIndex('kr', { label: oldLabel, pause: async () => { if (!held) { held = true; await gate; } } });
  await new Promise((r) => setImmediate(r));
  assert.ok(held, '전제: 만들기가 시리얼을 읽는 도중 멈췄다');
  await addPlace('kr', { label: 'short-sep', serial: 'A-101' });
  await addPlace('kr', { label: 'see A-101 here' });
  release(); await slow;
  bumpSnap();
  const r = await roomOf(OP_A, W.kr.room);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.ok(!r.text.includes('A-101'), `짧은 구분자 시리얼의 원문이 조회 계정에 없다: ${(r.body.places || []).map((p) => p.label).filter((l) => /see/.test(l))}`);
  // 자기 점검 대조는 원문 꼴까지(소스 — 키 집합만 보던 13 · 14회차 판은 ⓐ 를 깬 변이를 못 잡았다)
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.ok(mat.includes('!sameTagIndex(fresh, hit.idx)') && /for \(const \[k, g\] of a\.shapes\)/.test(mat), '자기 점검이 shapes 를 본다');
});

// ── X15-2 ──
test('X15-2: 세 법인을 보는 범위 계정 — 다른 계정이 담긴 법인 하나를 밀어내도 다음 목록은 그 하나만 다시 만든다(연쇄 없음)', async () => {
  restart(); bumpSnap(); await R.openRackDb();
  const size = {};
  for (const c of ['kr', 'us', 'c3', 'd4']) size[c] = M.corpIdxUnits(await M.corpSerialIndex(c));
  const cap = size.kr + size.us + size.c3;   // 셋만 담긴다
  assert.ok(size.d4 <= Math.min(size.kr, size.us, size.c3), `전제: d4 가 가장 작다(하나만 밀어내면 담긴다) ${JSON.stringify(size)}`);
  M._setCorpIdxMaxForTest(cap);
  try {
    // 19회차 반증 S19-2(2026-12-04): 조회 계정 판본은 범위와 무관하게 **원장 법인 전부**(kr · us · c3 · d4)의 시리얼로 가린다 — 상한이 셋만 담으면
    //   요청마다 담지 못한 하나만 다시 만든다(연쇄 없음 · 담긴 셋은 같은 요청이 밀어내지 않는다 — 14회차 R14L-2). 계정이 달라도(d4 범위) 같다.
    restart(); bumpSnap(); await R.openRackDb();
    const b0 = M._corpIdxStateForTest().builds;
    await call('GET /tools/rack', { user: OP_ABC });
    const s1 = M._corpIdxStateForTest();
    assert.equal(s1.builds - b0, 4, `첫 목록은 원장 법인 넷을 만든다 — ${JSON.stringify(s1)}`);
    assert.equal(s1.corps.length, 3, `셋만 담긴다 — ${JSON.stringify(s1)}`);
    await roomOf(OP_D, W.d4.room);   // 다른 계정 — 같은 재료(원장 법인 전부)
    const s2 = M._corpIdxStateForTest();
    // 20회차 R20L-1: 같은 원장 법인 묶음 · 같은 쓰기 번호면 합친 색인 캐시가 답한다(19회차 판: 담지 못한 하나만 다시)
    assert.equal(s2.builds - s1.builds, 0, `계정이 달라도 합친 캐시 — ${JSON.stringify(s2)}`);
    assert.equal(s2.corps.length, 3, JSON.stringify(s2));
    await call('GET /tools/rack', { user: OP_ABC });
    const s3 = M._corpIdxStateForTest();
    // 20회차 R20L-1: 원장이 그대로면 합친 색인 캐시가 답한다 — 담지 못한 하나도 다시 만들지 않는다(19회차 판: 하나 · 14회차 판: 범위 법인 수만큼 연쇄)
    assert.equal(s3.builds - s2.builds, 0, `다음 목록은 다시 만들지 않는다 — ${JSON.stringify(s3)}`);
    await call('GET /tools/rack', { user: OP_ABC });
    assert.equal(M._corpIdxStateForTest().builds - s3.builds, 0, '그다음 목록도');
    M._dropAllIdxForTest();   // 합친 캐시가 빠져도 연쇄 없음(15회차 검사 유지)
    const s4 = M._corpIdxStateForTest();
    await call('GET /tools/rack', { user: OP_ABC });
    assert.equal(M._corpIdxStateForTest().builds - s4.builds, 1, '합친 캐시 없이도 담지 못한 하나만(14회차 판: 범위 법인 수만큼 연쇄)');
  } finally { M._setCorpIdxMaxForTest(null); }
});

// ── X15-5 ──
test('X15-5: 캐시 상한은 고유 키 + 짧은 키의 원문 꼴 항목을 센다(키만 세면 구분자 짧은 키가 많은 법인이 상한의 2~2.6배 메모리)', async () => {
  restart(); bumpSnap(); await R.openRackDb();
  const ix = await M.corpSerialIndex('kr');
  let shapes = 0; for (const g of ix.shapes.values()) shapes += g.size;
  assert.ok(shapes > 0, '전제: kr 에 짧은 구분자 시리얼(A-101)이 있다');
  assert.equal(M.corpIdxUnits(ix), ix.set.size + shapes);
  assert.equal(M._corpIdxStateForTest().n, M.corpIdxUnits(ix), '캐시 셈 = 단위');
});

// ── M15-1 ──
test('M15-1 · M16-1: 자리표시 host(N/A · none · unknown · 0 · TBD · 443 · https://x · null · -1 · x · default)는 주소가 아니다 — id(FQDN) 규칙 · IP 리터럴과 짧은 이름(bmc · r01 · kr1)은 그대로', () => {
  for (const h of ['N/A', 'none', 'unknown', '0', 'TBD', '443', 'https://x', 'null', 'NULL', '-1', 'n/a:443', 'x', 'xxx', '-', ':443', 'default', 'Not Specified', 'n.a.']) {
    assert.equal(M._hostOfServerForTest({ host: h, id: 'idrac-9.mgmt.corp' }), 'idrac-9.mgmt.corp', JSON.stringify(h));
  }
  // 16회차 M16-1(재현): 15회차 판은 서비스 태그 판정(영숫자 4자 미만 · 연속 숫자)으로 짧은 정상 관리 주소를 재료에서 뺐다 — 3자 이름 · 대괄호 없는 IPv6 를 고정한다
  for (const h of ['1.2.3.4', '10.0.0.5:443', '[fe80::1]', 'https://esx1.corp/x', 'bmc7', 'BMC01', 'idrac-01', 'db1.corp',
    'bmc', 'r01', 'db1', 'kr1', 'kvm', 'n07', 'https://bmc:8443', 'https://kvm', 'https://n07:8443/redfish/v1', '2345::1', '[2345::1]:443', 'abc', 'n01']) {
    assert.equal(M._hostOfServerForTest({ host: h, id: 'idrac-9.mgmt.corp' }), M.cleanTag(h), h);
  }
});

// ── X15-3 ──
test('X15-3: 상대 수 — 비동기판(4,096개마다 멈춤)과 동기판이 무작위 무리에서 같은 답 · 상대 id 는 동기', async () => {
  let seed = 151; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  let pauses = 0; const pause = async () => { pauses += 1; };
  for (let round = 0; round < 120; round += 1) {
    const byKey = new Map(); const nDev = 2 + rnd(round < 100 ? 60 : 6000); const nKey = 1 + rnd(round < 100 ? 10 : 4);
    for (let d = 0; d < nDev; d += 1) {
      const id = `p${String(rnd(100000)).padStart(6, '0')}-${d}`; const m = 1 + rnd(3);
      for (let j = 0; j < m; j += 1) { const k = `k${rnd(nKey)}`; if (!byKey.has(k)) byKey.set(k, new Set()); byKey.get(k).add(id); }
    }
    const a = R._sharedGroupsForTest(byKey); const b = R._sharedGroupsForTest(byKey);
    for (const g of byKey.values()) for (const id of [...g].slice(0, 30)) {
      if (!a.has(id)) continue;
      assert.equal(await b.totalAsync(id, pause), a.total(id), `round ${round} ${id}`);
      assert.deepEqual(b.idsOf(id, 20), a.partners(id, 20).ids);
    }
  }
  assert.ok(pauses > 0, '큰 꼴에서 멈춘다');
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  assert.ok(!/function\*\s*(unionSize|partnersOf)/.test(db), '생성기를 쓰지 않는다(뜨거운 고리 비용 — 14회차 판 +30%)');
});

// ── X15-1 · X15-4(병적 원장 — SQL 로 만든 큰 겹침) ──
async function pathological(D, tag) {
  R._closeForTest();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(process.env.RACK_DB);
  let n = 0; const id = () => `${tag}${(++n).toString(16).padStart(13, '0')}`;
  db.exec('BEGIN');
  const site = id(); db.prepare('INSERT INTO rack_site (id,corp_id,name,sort,created_at) VALUES (?,?,?,?,?)').run(site, 'px', `PS-${tag}`, 0, 0);
  const room = id(); db.prepare('INSERT INTO rack_room (id,site_id,name,sort,rev,updated_at) VALUES (?,?,?,?,0,?)').run(room, site, 'PR', 0, 0);
  const insRack = db.prepare('INSERT INTO rack_rack (id,room_id,name,row_name,type_id,height_u,role,pdu_a,pdu_b,sort) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const insPlace = db.prepare('INSERT INTO rack_place (id,rack_id,face,u_start,u_size,kind,label,model,serial,serial_key,extra_serials,note,rated_w,op_w,weight_kg,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  let rack = null;
  for (let i = 0; i < D; i += 1) {
    if (i % 40 === 0) { rack = id(); insRack.run(rack, room, `K${i}`, 'A', '', 42, '', 2, 2, i); }
    const s = 'TWIN0000000Z'; const ex = [...(i % 2 === 0 ? ['HALFKEY000Z'] : []), `PAIR${String(i >> 1).padStart(7, '0')}Z`];
    insPlace.run(id(), rack, 'full', 1 + (i % 40), 1, 'storage', `a${i}`, 'm', s, L.serialKeyOf(s), JSON.stringify(ex), '', null, null, null, 0);
  }
  db.exec("DELETE FROM rack_meta WHERE k IN ('placeKeys')");
  db.exec('COMMIT'); db.close();
  restart(); await R.openRackDb(); await R._resyncForTest();
  return room;
}

test('X15-1 · K16-1: 관리자 전산실 응답은 한 시점 — 상대 수를 세는 틈에 이름 바꾸기 · 빼기가 끼면 다시 읽어 상대 위치 글이 같은 응답의 장비 목록과 맞는다', async () => {
  const room = await pathological(600, 'f15');
  bumpSnap();
  const before = (await roomOf(ADMIN, room)).body;
  // 상대 목록(id 가 가장 작은 20곳)에 실제로 나오는 장비를 고른다 — 목록 밖 장비를 바꾸면 시험이 아무것도 보지 않는다(메인 첫 판이 그랬다 · 변이 Q01 생존)
  const freq = new Map(); for (const p of before.places) for (const w of p.serialDupWith || []) { const l = w.split(' · ').pop(); freq.set(l, (freq.get(l) || 0) + 1); }
  const [la, lb] = [...freq].sort((a, b) => b[1] - a[1]).map(([l]) => l);
  const pA = before.places.find((p) => p.label === la); const pB = before.places.find((p) => p.label === lb);
  assert.ok(pA && pB && freq.get(la) > 100 && freq.get(lb) > 100, `전제: 두 장비가 상대 목록에 자주 나온다 ${la} ${freq.get(la)} · ${lb} ${freq.get(lb)}`);
  let wrote = false;
  RT._setBeforeDupTotalsForTest(async () => {
    if (wrote) return; wrote = true;
    const u = await R.updatePlace({ roomId: room, rev: before.rev, user: 't', id: pA.id, input: { label: `${pA.label}-RENAMED` } });
    await R.removePlace({ roomId: room, rev: u.rev, user: 't', id: pB.id });
  });
  let got;
  try { got = (await roomOf(ADMIN, room)).body; } finally { RT._setBeforeDupTotalsForTest(null); }
  assert.ok(wrote, '전제: 상대 수 앞에서 원장을 바꿨다');
  const labels = new Set(got.places.map((p) => p.label));
  // 16회차 K16-1: 관리자 판본도 원장 표식으로 판정한다 — 읽는 도중의 커밋이면 통째로 다시 읽어 **쓰기 뒤** 한 시점(15회차 판은 쓰기 앞 목록 + 쓰기 앞 위치 글)
  assert.ok(labels.has(`${pA.label}-RENAMED`) && !labels.has(pA.label) && !labels.has(pB.label), '장비 목록은 쓰기 뒤 시점(다시 읽음)');
  let listed = 0;
  for (const p of got.places) for (const w of p.serialDupWith || []) {
    listed += 1;
    const lab = w.split(' · ').pop();
    assert.ok(labels.has(lab), `상대 위치 글 '${w}' 의 장비가 같은 응답의 목록에 있다(14회차 판: 바꾼 이름 · 뺀 장비가 섞였다)`);
  }
  assert.ok(listed > 0, '전제: 상대 위치 글이 있다');
  for (const p of got.places) if ((p.serialDupWith || []).length < 20) assert.ok(!(p.serialDupMore > 0), '앞 20곳 + 남은 수 계약');
});

test('X15-4: 관리자 전산실 조회는 상대 수를 세는 동안 루프를 비운다(1ms 타이머가 돈다) · 답은 동기 셈과 같다', async () => {
  const room = await pathological(3000, 'f16');
  bumpSnap();
  await roomOf(ADMIN, room);   // 데우기
  let ticks = null;
  RT._setBeforeDupTotalsForTest(async () => {
    ticks = 0;
    const t = setInterval(() => { ticks += 1; }, 1);
    RT._setBeforeDupTotalsForTest(null);
    after(() => clearInterval(t));
    W.tick = t;
  });
  const t0 = performance.now();
  const r = await roomOf(ADMIN, room);
  const ms = performance.now() - t0;
  clearInterval(W.tick);
  assert.equal(r.statusCode, 200);
  assert.ok(ticks > 0, `상대 수를 세는 동안 타이머가 ${ticks}번 돌았다(${ms.toFixed(0)}ms) — 양보가 없으면 0`);
  const ix = await R.placedSerialIndex('px', { partners: true });
  for (const p of r.body.places.slice(0, 50)) {
    const want = ix.shared.total(p.id);
    assert.equal((p.serialDupWith || []).length + (p.serialDupMore || 0), Math.min(want, 20) + Math.max(0, want - 20), p.id);
  }
});

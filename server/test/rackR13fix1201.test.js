// 랙 실장도 — 2026-12-01 13회차(12회차 확정분 수정의 반증 — 3축 · 결함마다 2관점) 수정의 회귀.
//   L13-1(보통 · 12회차 수정이 만든 것): 원장 쓰기 번호가 원장 전체에 하나 · 차례를 기다리기 전에 잡음 · 범위 조회 계정이 다시 읽을 때마다 법인 시리얼 색인을 새로 —
//     법인별 번호(`rack/db.js ledgerMark · ledgerChanged`) · 표식은 흡수 차례가 등록부를 읽기 바로 앞에서 · 법인 시리얼 색인은 원장 표로 캐시(`rack/material.js corpSerialIndex`).
//   L13-2(낮음 · 그 전부터): 겹침 상대가 무리 크기² — 무리마다 한 번 고르기(`rack/db.js sharedGroups`) · 조회 계정은 무리를 만들지 않는다.
//   M13-1(낮음 · 12회차가 만든 것): 범위 관리자의 시리얼 칸 검사는 볼 수 있는 서버로(재료 목록이면 빌린 귀속으로 S7-1 오라클) · M13-2: 그 단언이 헛통과였다.
//   M13-3: OME 연결 주소도 재료 · M13-4: host 가 공백뿐이면 id 규칙으로 · W13-4: 하나만 풀리는 곳은 순위와 무관하게 출처에 · 엑셀: 없는 전산실은 잠금 앞에서 404.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr13fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const { acquireExport } = await import(`${S}/util/exportBusy.js`);
const IC = await import(`${S}/routes/admin/idracCore.js`);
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
const ADMIN = U('admin', 'admin'); const ADMIN_A = U('admin-a', 'admin', ['vc-a']);
const OP = U('op', 'operator'); const OP_A = U('op-a', 'operator', ['vc-a']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: 'vc-b', name: 'b', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
dc.addDatacenter({ id: 'us', name: 'US' }); dc.setVcenterDatacenter('vc-b', 'us');
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const roomOf = async (user, room) => (await call('GET /tools/rack/room/:id', { user, params: { id: room } }));
const labelsOf = (body) => (body?.places || []).map((p) => p.label);
const W = {};
const addPlace = async (label, extra = {}) => {
  const u = W.u = (W.u || 0) + 1;
  const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label, ...extra } });
  W.rev = p.rev; return p.id;
};
const WB = (id, host, tag, vc = 'vc-a') => ({ id, name: id, host, serviceTag: tag, vcenterId: vc });

test('준비 — 법인 둘(kr · us)', async () => {
  W.site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: W.site, name: 'R' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A', heightU: 42 } });
  W.rack = k.id; W.rev = k.rev;
  await addPlace('k1', { serial: 'KRSER001' });
  W.usSite = (await okOp({ op: 'site.add', corpId: 'us', name: 'US-S' })).id;
  W.usRoom = (await okOp({ op: 'room.add', siteId: W.usSite, name: 'US-R' })).id;
  const u = await okOp({ op: 'rack.add', roomId: W.usRoom, rev: 0, rack: { name: 'UA', heightU: 42 } });
  W.usRack = u.id; W.usRev = u.rev;
});

// ── L13-1 ──
test('L13-1: 원장 쓰기 번호는 법인마다 — 그 법인 쓰기만 그 법인 번호를 · 랙 종류는 모든 법인 · 실패한 쓰기는 그대로', async () => {
  const m0 = R.ledgerMark();
  await okOp({ op: 'room.rename', id: W.usRoom, name: 'US-R2' });
  assert.equal(R.ledgerChanged(m0, ['kr']), false, '다른 법인(us) 쓰기는 kr 번호를 바꾸지 않는다');
  assert.equal(R.ledgerChanged(m0, ['us']), true);
  assert.equal(R.ledgerChanged(m0, null), true, '모든 법인(목록)은 바뀌었다');
  const m1 = R.ledgerMark();
  const t = await okOp({ op: 'type.add', name: 'T13', heightU: 42 });
  assert.equal(R.ledgerChanged(m1, ['kr']), true, '랙 종류(전 법인 공용)는 모든 법인');
  await okOp({ op: 'type.remove', id: t.id });
  const m2 = R.ledgerMark();
  const miss = await op({ op: 'room.rename', id: 'deadbeefdeadbeef', name: 'x' });
  assert.equal(miss.statusCode, 404);
  assert.equal(R.ledgerChanged(m2, ['kr']), false, '없는 전산실 쓰기(ROLLBACK)는 kr 번호를 바꾸지 않는다');
  await okOp({ op: 'room.rename', id: W.usRoom, name: 'US-R' });
  // 핸들이 바뀌면 옛 표식은 모두 바뀐 것으로(닫힌 쪽)
  const m3 = R.ledgerMark();
  R._closeForTest(); await R.openRackDb();
  assert.equal(R.ledgerChanged(m3, ['kr']), true);
  assert.notEqual(R.ledgerCorpLabel('kr', m3), R.ledgerCorpLabel('kr'));
});

test('L13-1 재현: 다른 법인의 쓰기 하나로 범위 조회 계정이 다시 읽지 않는다(전산실 · 판 목록 · 판 상세) · 같은 법인 쓰기는 다시 읽는다 · 목록은 모든 법인', async () => {
  const tries = [];
  try {
    let usName = 0;
    RT._setAfterViewerForTest(async (i) => { tries.push(i); if (i === 0) await okOp({ op: 'room.rename', id: W.usRoom, name: `US-R${++usName}` }); });
    for (const user of [OP, OP_A]) {
      tries.length = 0;
      assert.equal((await roomOf(user, W.room)).statusCode, 200);
      assert.deepEqual(tries, [0], `${user.username}: 전산실 — 다른 법인 쓰기로 다시 읽지 않는다(12회차 판은 [0, 1])`);
      tries.length = 0;
      const v = await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } });
      assert.equal(v.statusCode, 200); assert.deepEqual(tries, [0], `${user.username}: 판 목록`);
      tries.length = 0;
      const d = await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(v.body.latestId) }, query: { corp: 'kr' } });
      assert.equal(d.statusCode, 200); assert.deepEqual(tries, [0], `${user.username}: 판 상세`);
      tries.length = 0;
      assert.equal((await call('GET /tools/rack', { user })).statusCode, 200);
      assert.deepEqual(tries, [0, 1], `${user.username}: 목록은 랙 종류 이름을 전 법인 시리얼로 가린다 — 모든 법인 번호`);
    }
    // 다른 법인의 장비 쓰기(전산실 쓰기 roomWrite) · 데이터센터 쓰기도 같다
    let un = 0;
    RT._setAfterViewerForTest(async (i) => {
      tries.push(i);
      if (i === 0) { const p = await okOp({ op: 'place.add', rackId: W.usRack, rev: W.usRev, place: { face: 'full', uStart: 10 + (un++), uSize: 1, kind: 'other', label: 'uw', serial: `USW${un}SER` } }); W.usRev = p.rev; }
    });
    tries.length = 0;
    assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
    assert.deepEqual(tries, [0], '다른 법인 장비 쓰기');
    RT._setAfterViewerForTest(async (i) => { tries.push(i); if (i === 0) await okOp({ op: 'site.rename', id: W.usSite, name: `US-S${++un}` }); });
    tries.length = 0;
    assert.equal((await call('GET /tools/rack/versions', { user: OP_A, query: { corp: 'kr' } })).statusCode, 200);
    assert.deepEqual(tries, [0], '다른 법인 데이터센터 쓰기');
    // 같은 법인(kr) 쓰기는 다시 읽는다
    RT._setAfterViewerForTest(async (i) => { tries.push(i); if (i === 0) await okOp({ op: 'room.rename', id: W.room, name: 'R-x' }); });
    tries.length = 0;
    assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
    assert.deepEqual(tries, [0, 1]);
  } finally { RT._setAfterViewerForTest(null); await okOp({ op: 'room.rename', id: W.room, name: 'R' }); await okOp({ op: 'room.rename', id: W.usRoom, name: 'US-R' }); }
});

test('L13-1: 표식은 흡수 차례가 등록부를 읽기 바로 앞에서 — 차례를 기다리는 동안 끝난 같은 법인 쓰기로는 다시 읽지 않는다', async () => {
  const tries = [];
  let release; const gate = new Promise((r) => { release = r; });
  let entered = false;
  // 차례를 붙잡는 흡수(배열 차례 — 대조 앞 양보에서 멈춘다)
  const hold = M.absorbFleet([], { pause: async () => { entered = true; await gate; } });
  try {
    while (!entered) await new Promise((r) => setImmediate(r));
    RT._setAfterViewerForTest(async (i) => { tries.push(i); });
    const view = roomOf(OP_A, W.room);
    for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    assert.ok(M._turnStateForTest().waiting >= 1, '조회가 차례를 기다린다');
    await R.renameRoom({ id: W.room, name: 'R-wait', user: 'admin' });   // 기다리는 동안 끝난 같은 법인 쓰기
    release();
    const r = await view;
    assert.equal(r.statusCode, 200);
    assert.deepEqual(tries, [0], '표식이 차례 안(쓰기 뒤)이라 다시 읽지 않는다(12회차 판은 차례 앞 — [0, 1])');
    assert.equal(r.body.room.name, 'R-wait');
  } finally { release(); await hold; RT._setAfterViewerForTest(null); await R.renameRoom({ id: W.room, name: 'R', user: 'admin' }); }
  const src = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  const run = src.slice(src.indexOf('async function runAbsorb('), src.indexOf('export function currentMaterialSets('));
  assert.ok(run.indexOf('const ledger = R.ledgerMark();') > 0 && run.indexOf('const ledger = R.ledgerMark();') < run.indexOf('fleetAndMaterialServers()'), '등록부 읽기 바로 앞');
});

test('L13-1: 법인 시리얼 색인은 원장 표로 캐시 — 다른 법인 쓰기 뒤에는 다시 만들지 않는다 · 같은 법인 쓰기 뒤에는 새로 · 핸들이 바뀌면 새로', async () => {
  restart();
  assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
  const s0 = M._corpIdxStateForTest();
  assert.ok(s0.corps.includes('kr'), JSON.stringify(s0));
  assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
  assert.equal(M._corpIdxStateForTest().builds, s0.builds, '같은 원장 — 다시 만들지 않는다');
  // 19회차 반증 S19-2(2026-12-04): 조회 계정 판본은 모든 원장 글을 **전 법인** 원장 시리얼로 가린다(`ledgerSerialIndex`) — 다른 법인의 쓰기는 **그 법인 색인만 한 번** 새로 만든다
  //   (L13-1 이 막은 것은 '쓰기마다 · 요청마다 모든 법인을 다시' 였다 — 그 뒤 요청은 다시 만들지 않는다). 이 전산실 법인(kr)의 색인은 그대로다.
  await okOp({ op: 'room.rename', id: W.usRoom, name: 'US-R9' });
  assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
  assert.equal(M._corpIdxStateForTest().builds, s0.builds + 1, '다른 법인 쓰기 — 그 법인 하나만 한 번 새로');
  assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
  assert.equal(M._corpIdxStateForTest().builds, s0.builds + 1, '그 뒤 같은 원장 — 다시 만들지 않는다');
  await addPlace('k2', { serial: 'KRSER002' });
  const r = await roomOf(OP_A, W.room);
  assert.equal(r.statusCode, 200);
  assert.equal(M._corpIdxStateForTest().builds, s0.builds + 2, '같은 법인 쓰기 — 한 번 새로');
  R._closeForTest(); await R.openRackDb();
  assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
  assert.equal(M._corpIdxStateForTest().builds, s0.builds + 2 + M._corpIdxStateForTest().corps.length, '핸들이 바뀌면 원장 법인 전부 새로');
  await okOp({ op: 'room.rename', id: W.usRoom, name: 'US-R' });
});

test('L13-1: 캐시한 색인이 새 시리얼을 담는다 — 같은 법인에서 놓은 시리얼이 든 이름은 다음 조회에서 가린다 · SQL 로 고친 원장은 자기 점검이 잡는다', async () => {
  await roomOf(OP_A, W.room);   // 캐시를 채운다
  const id = await addPlace('k3', { serial: 'NEWSER13X' });
  await addPlace('see NEWSER13X here');
  const r = await roomOf(OP_A, W.room);
  assert.equal(r.statusCode, 200);
  assert.ok(!r.text.includes('NEWSER13X'), '새 시리얼이 이름에서 가려진다(캐시가 낡지 않았다)');
  void id;
  // 번호를 올리지 않는 쓰기(SQL) — 자기 점검(RACK_SELF_CHECK=1)이 캐시 어긋남을 던진다
  const db = await R.openRackDb();
  db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)').run('kr', 'sqlonly13');
  const bad = await roomOf(OP_A, W.room);
  assert.equal(bad.statusCode, 500, '자기 점검이 던진다');
  await R._resyncForTest();
  assert.equal((await roomOf(OP_A, W.room)).statusCode, 200);
});

test('L13-1: 캐시의 표는 시리얼을 읽기 **앞**에서 — 만드는 도중에 끝난 같은 법인 쓰기의 시리얼은 다음 조회가 새로 만들어 가린다', async () => {
  M._dropIndexForTest();
  const added = [];
  let k = 0;
  // 양보마다 같은 법인 쓰기 둘 — 시리얼 S 를 가진 장비 · 그 S 를 이름에 적은 다른 장비(자기 시리얼이 아니라 법인 색인으로만 가려진다).
  //   마지막 양보는 색인 만들기(tagIndexOfAsync) 안 — 그 쓰기의 시리얼은 이 색인에 없다
  const pause = async () => { k += 1; const sn = `MIDB${k}SERQ`; added.push(sn); await addPlace(`mid${k}`, { serial: sn }); await addPlace(`see ${sn} ref`); };
  await M.corpSerialIndex('kr', { pause });
  assert.ok(added.length >= 2, `양보 ${added.length}번`);
  for (const user of [OP_A]) {
    const r = await roomOf(user, W.room);
    assert.equal(r.statusCode, 200, `${user.username}: ${JSON.stringify(r.body)?.slice(0, 200)}`);
    for (const sn of added) assert.ok(!r.text.includes(sn), `${user.username}: ${sn} 가 이름에 원문으로`);
  }
});

test('L13-1: 만드는 중인 색인은 **같은 표**일 때만 함께 기다린다 — 그 사이 쓰기가 있었으면 새로 만든다(옛 표의 색인을 받지 않는다)', async () => {
  const { stripTags } = await import(`${S}/rack/textMask.js`);
  M._dropIndexForTest();
  let release; const gate = new Promise((r) => { release = r; }); let entered = false;
  const pA = M.corpSerialIndex('kr', { pause: async () => { entered = true; await gate; } });
  try {
    while (!entered) await new Promise((r) => setImmediate(r));
    await addPlace('shr', { serial: 'SHRBLD13Q' });   // 만드는 도중의 같은 법인 쓰기 — 표가 바뀐다
    const pB = M.corpSerialIndex('kr', { label: R.ledgerCorpLabel('kr') });
    const got = await Promise.race([pB, new Promise((r) => setTimeout(() => r('blocked'), 1000))]);
    assert.notEqual(got, 'blocked', '옛 표로 만드는 중인 색인을 기다리지 않는다');
    assert.ok(stripTags('see SHRBLD13Q', got).includes('•••'), '새 표의 색인은 그 쓰기의 시리얼을 담는다');
  } finally { release(); await pA; }
  const src = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  assert.ok(/_seenReady = true; _seenFails = 0; bumpLedger\(null\);/.test(src), '읽을 때 시리얼 기록을 다시 채우면 모든 법인 번호를 올린다(쓰기 없이 재료가 는다)');
});

test('L13-1: 캐시 상한(고유 키 합)을 넘으면 담지 않는다(14회차 R14L-2 — 혼자 넘는 법인은 담지 않는다 · 같은 요청 법인은 밀어내지 않는다 · 상세는 rackR14fix1201)', async () => {
  restart();
  await okOp({ op: 'place.add', rackId: W.usRack, rev: W.usRev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'u1', serial: 'USSER001' } }).then((p) => { W.usRev = p.rev; });
  M._setCorpIdxMaxForTest(1);
  try {
    await call('GET /tools/rack', { user: OP_A });   // 범위 계정 목록 — 랙 종류 이름을 전 법인 시리얼로(두 법인 색인)
    const s = M._corpIdxStateForTest();
    assert.equal(s.corps.length, 0, JSON.stringify(s));
    assert.equal(s.n, 0);
  } finally { M._setCorpIdxMaxForTest(null); }
});

// ── L13-2 ──
test('L13-2: 상대 무리 — 무작위 무리(주 + 추가 시리얼 · 여러 무리)에서 무차별 계산과 같다(상대 앞 n 개 · 상대 수)', () => {
  let seed = 131; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  for (let round = 0; round < 300; round += 1) {
    const byKey = new Map();
    const nDev = 2 + rnd(40); const nKey = 1 + rnd(12);
    const devKeys = new Map();
    for (let d = 0; d < nDev; d += 1) {
      const id = `p${String(rnd(1000)).padStart(3, '0')}-${d}`;
      const ks = new Set(); const m = 1 + rnd(3);
      for (let j = 0; j < m; j += 1) ks.add(`k${rnd(nKey)}`);
      devKeys.set(id, ks);
      for (const k of ks) { let g = byKey.get(k); if (!g) { g = new Set(); byKey.set(k, g); } g.add(id); }
    }
    const sh = R._sharedGroupsForTest(byKey);
    for (const [id, ks] of devKeys) {
      const union = new Set(); for (const k of ks) for (const x of byKey.get(k)) if (x !== id) union.add(x);
      const n = rnd(25);
      if (!union.size) { assert.equal(sh.has(id), false); continue; }
      assert.equal(sh.has(id), true);
      const got = sh.partners(id, n);
      assert.deepEqual(got.ids, [...union].sort().slice(0, n), `회차 ${round} ${id} n=${n}`);
      assert.equal(got.total, union.size, `회차 ${round} ${id}`);
      assert.deepEqual(sh.partners(id).ids, [...union].sort());
    }
  }
});

test('L13-2: 한 키를 모두가 나눠도 상대 고르기는 선형(무리마다 한 번 — 훑은 수의 성장비 · 시간 비율은 보조) · 조회 계정은 무리를 만들지 않는다', async () => {
  const one = (N) => { const g = new Set(); for (let i = 0; i < N; i += 1) g.add(`id${String(i).padStart(6, '0')}`); return new Map([['k', g]]); };
  // 16회차 K16-7(재현): 예전 판(4배 크기 · 기준 9배 · 벽시계 · 작은 쪽 3회 뒤 큰 쪽 3회)은 다른 시험 · 점검이 함께 돌면 흔들려(15.4배 — 제곱 신호와 같은 값)
  //   변이 판정에 잡음을 넣었다(무관한 변이를 '잡힘' 으로 · 생존 변이 MA8 을 가렸다). docs/rules/common.md 의 비율 시험 틀로 — **8배 크기**(선형 약 8 · 제곱 약 64) ·
  //   **기준 24배** · 작은 쪽 · 큰 쪽을 **번갈아 5회** 재 각각 최솟값 · 벽시계 대신 **이 프로세스의 CPU 시간**(`process.cpuUsage` — 바깥 부하에 덜 흔들린다).
  // 17회차(2026-12-03 — v3.74.1 릴리스 실행이 이 단언 하나로 실패 · 24.7배): 1천 → 8천 대를 **한 번씩** 재면 큰 쪽이 같은 프로세스의 GC · JIT 상태에 따라
  //   2.7~9.3ms 로 갈렸다(작은 쪽 0.35ms) — 같은 코드가 이 파일 안에서 7.1~27.1배(단독 실행 15회 중 4회 실패 · 부하 없음). 최솟값 5회로도 걸러지지 않는다(그 프로세스 내내 높다).
  //   크기를 키우면 더 나쁘다(4천 → 3만 2천 대는 부하 없이도 약 21배 — 작업 집합이 캐시를 넘는다고 추정). **크기는 작게 · 일은 반복**한다(500 → 4천 대 × REPS 번 —
  //   작은 쪽 약 3~4ms): 이 파일 안 단독 5회 8.0~9.3배 · 메모리 부하 2개 + 다른 랙 시험 8개 병렬 속 20회 7.5~11.1배(10번 반복 판은 같은 조건 6.5~15.6배라 20번) ·
  //   제곱 변이 2건(장비마다 무리 전체에서 다시 고르기 · 무리마다 한 번 기억 없음) 61.5 · 59.5배로 실패. 틀은 docs/rules/common.md 비율 시험.
  // 2026-12-08(흔들림 줄임): 위 틀도 '극단 부하에서 두 번 실패'(rack.md 16회차)가 남았고, 같은 코드를 한 프로세스에서 10번 재면 평시에도 8.6~14.9배로 오르내렸다.
  //   그래서 **주 단언은 결정적인 일의 양**이다 — 무리를 만들고 모두의 상대를 고를 때 `smallestN` 이 실제로 훑은 수(`_pickScannedForTest`)와 합집합 셈 수.
  //   ① 4천 대 / 5백 대의 훑은 수 성장비 < 16(선형 8 · N^1.5 약 23 · 제곱 64 — 결정적이라 흔들리지 않는다) ② 무리의 모든 장비를 적어도 한 번 훑는다(고르기가
  //   smallestN 을 거치지 않으면 셈이 0 이라 ① 이 헛통과한다 — 그런 리팩터링이면 계수기와 이 단언을 함께 고칠 것) ③ 합집합 셈 0.
  //   정확히 N 으로 묶지 않는다(반증 F2 — 무리마다 한 번 정렬해 두기 · 상위 n+1 안에서 다시 고르기 같은 선형 리팩터링을 막았다).
  //   시간 비율은 셈이 닿지 않는 악화(예: 장비마다 무리를 정렬)를 위한 **보조** — **세 번 중 두 번**이 24배를 넘으면 실패(앞 두 번이 같으면 거기서 끝).
  //   반증 F1: '세 번 모두 넘어야 실패' 판은 기준 근처(20~30배)의 악화를 한 번 판보다도 덜 잡았다(실제 시험 짝지은 10회 — 앞 1/7 훑기: 한 번 3 · 세 번 모두 1 · 셋 중 둘 4 /
  //   앞 1/8: 2 · 0 · 1 — 셋 중 둘은 한 번 판과 대등하고 세 번 모두 판보다 낫다 · 앞 1/7 꼴은 약 절반만 잡힌다 — 기준 근처 악화는 시간으로 확실히 못 잡는다).
  //   거짓 실패는 두 번 튀어야 난다(측정이 서로 독립이면 약 3p² — 17회차의 '그 프로세스 내내 높다' 꼴이면 줄지 않는다). 제곱 변이는 29~77배였다(앞 1/4 훑기 29~36 · 1/2 38~47 · filter 57~77).
  const work = (byKey) => {
    const p0 = R._pickScannedForTest(); const u0 = R._unionRunsForTest();
    const sh = R._sharedGroupsForTest(byKey);
    for (const id of byKey.get('k')) sh.partners(id, RT.SERIAL_DUP_SHOW);
    return { picked: R._pickScannedForTest() - p0, unions: R._unionRunsForTest() - u0 };
  };
  const w5 = work(one(500)); const w40 = work(one(4000));
  for (const [N, w] of [[500, w5], [4000, w40]]) {
    assert.ok(w.picked >= N, `무리 하나(${N}대)의 장비를 적어도 한 번 훑는다 — 지금 ${w.picked}(고르기가 smallestN 을 거치지 않으면 계수기와 이 단언을 함께 고칠 것)`);
    assert.equal(w.unions, 0, '무리 하나면 합집합 셈이 없다');
  }
  assert.ok(w40.picked / w5.picked < 16, `8배 대수에 훑은 수 ${(w40.picked / w5.picked).toFixed(1)}배(선형 8 · 제곱 64) — ${w5.picked} → ${w40.picked}`);
  const REPS = 20;
  const cpu = (byKey) => {
    const c0 = process.cpuUsage();
    for (let r = 0; r < REPS; r += 1) {
      const sh = R._sharedGroupsForTest(byKey);
      for (const id of byKey.get('k')) sh.partners(id, RT.SERIAL_DUP_SHOW);
    }
    const d = process.cpuUsage(c0); return (d.user + d.system) / 1000;
  };
  const small = one(500); const big = one(4000);
  const ratioOnce = () => {
    cpu(small); cpu(big);   // 데우기
    let a = Infinity; let b = Infinity;
    for (let i = 0; i < 5; i += 1) { a = Math.min(a, cpu(small)); b = Math.min(b, cpu(big)); }
    return { r: b / Math.max(a, 0.2), a, b };
  };
  const tries = [];
  for (let t = 0; t < 3; t += 1) {
    tries.push(ratioOnce());
    const over = tries.filter((m) => m.r >= 24).length;
    if (over >= 2 || tries.length - over >= 2) break;   // 셋 중 둘이 정해지면 끝
  }
  assert.ok(tries.filter((m) => m.r >= 24).length < 2, `8배 대수에 세 번 중 두 번 이상 24배 이상(무리² 면 약 64배) — ${tries.map((m) => `${m.r.toFixed(1)}배(CPU ${m.a.toFixed(2)} → ${m.b.toFixed(2)}ms)`).join(' · ')}`);
  const ix = await R.placedSerialIndex('kr', { partners: false });
  assert.equal(ix.shared, null, '조회 계정 판본은 무리를 만들지 않는다');
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  assert.ok(src.includes('await R.placedSerialIndex(corpId, { partners: admin })'), '전산실 조회는 관리자만 무리를 만든다');
});

// ── M13-1 · M13-2 ──
test('M13-1 재현 · M13-2: 범위 관리자의 시리얼 칸 검사는 볼 수 있는 서버로 — 빌린 귀속으로 범위에 들어온 빠진 서버는 400 이 아니다(낡은 rev 409) · 출력은 닫혀 있다', async () => {
  // 귀속 색인은 스냅샷 세대 + 10초 캐시(`idracCorpIndex`) — 세대를 올려 이 시험의 등록부로 다시 만들게 한다 · vc-a 에 일련번호가 자리표시 값인 ESXi(화이트박스)
  const snap0 = store.snapshot;
  store.snapshot = { ...snap0, generatedAt: Date.now() + 1000, hosts: [{ id: 'h1', name: 'esx-a1', vcenterId: 'vc-a', serviceTag: 'To Be Filled By O.E.M.' }] };
  try {
  // (a) 중앙 kr 서버 srv-001(vc-a)과 id 만 같은 us 엣지 서버 — 합치기에서 빠지고 귀속은 중앙 것을 빌린다
  registry.importServers([{ id: 'srv-001', name: 'srv-001', host: 'https://srv-001.kr.example', username: 'root', password: 'x', serviceTag: 'KRCEN001', vcenterId: 'vc-a' }], 'merge');
  RI.setCollectorServers('eus', 'us', [{ id: 'srv-001', name: 'us-secret', host: 'us-secret.us.example', serviceTag: 'USSEC001', datacenterId: 'us' }]);
  // (b) 자리표시 태그 us 서버 둘 — 둘째가 합치기에서 빠진다
  RI.setCollectorServers('eus2', 'us', [WB('wbu1', 'wb-us-1.us.example', 'To Be Filled By O.E.M.', ''), WB('wbu2', 'wb-us-2.us.example', 'To Be Filled By O.E.M.', '')]);
  const fleetHosts = M.fleetServers().map((s) => s.host);
  for (const h of ['us-secret.us.example', 'wb-us-2.us.example']) assert.ok(!fleetHosts.includes(h), `전제: '${h}' 는 합친 목록에 없다(M13-2 — 헛통과 방지)`);
  const matHosts = M.fleetAndMaterialServers().mat.map((s) => s.host);
  for (const h of ['us-secret.us.example', 'wb-us-2.us.example']) assert.ok(matHosts.includes(h), `전제: '${h}' 는 재료 목록에 있다`);
  const inScopeByMat = IC.scopeIdracServers({ user: ADMIN_A, query: {} }, M.fleetAndMaterialServers().mat).servers.map((x) => x.host);
  for (const h of ['us-secret.us.example', 'wb-us-2.us.example']) assert.ok(inScopeByMat.includes(h), `전제: 재료 목록으로 판정하면 '${h}' 가 빌린 귀속으로 범위 안(12회차 판의 오라클 꼴) — ${inScopeByMat}`);
  const stale = W.rev - 1;
  for (const probe of ['us-secret.us.example', 'wb-us-2.us.example', 'not-registered.us.example']) {
    const r = await op({ op: 'place.add', rackId: W.rack, rev: stale, place: { face: 'full', uStart: 41, uSize: 1, kind: 'server', label: 'x', serial: probe } }, ADMIN_A);
    assert.equal(r.statusCode, 409, `${probe}: ${JSON.stringify(r.body)} — 볼 수 없는 서버의 등록 여부가 400/409 차이로 새지 않는다`);
  }
  // 범위 관리자가 저장해도 출력은 닫혀 있다 — 시리얼을 보는 조회 계정에는 함대 색인(재료 전부)이 비운다 · 범위 계정은 시리얼을 받지 않는다
  const id = await addPlace('probe-holder', { serial: 'us-secret.us.example' }).catch(() => null);
  if (!id) {   // 전체 범위 관리자는 함대 색인으로 거절한다 — 범위 관리자로 저장
    const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 41, uSize: 1, kind: 'server', label: 'holder', serial: 'us-secret.us.example' } }, ADMIN_A);
    W.rev = p.rev; W.holder = p.id;
  } else W.holder = id;
  for (const user of [OP, OP_A]) {
    const v = await roomOf(user, W.room);
    assert.equal(v.statusCode, 200);
    const p = v.body.places.find((x) => x.id === W.holder);
    assert.equal(p.serial || '', '', `${user.username}: 시리얼 칸의 등록 주소는 비운다`);
    assert.ok(!v.text.includes('us-secret.us.example'), user.username);
  }
  // 전체 범위 관리자는 함대 색인(재료 전부 — 빠진 서버까지)으로 거절한다
  const full = await op({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 42, uSize: 1, kind: 'server', label: 'y', serial: 'wb-us-2.us.example' } });
  assert.equal(full.statusCode, 400, JSON.stringify(full.body));
  const g = await okOp({ op: 'place.remove', id: W.holder, rev: W.rev }); W.rev = g.rev;
  } finally {
    RI.clearCollectorServers('eus'); RI.clearCollectorServers('eus2');
    store.snapshot = { ...snap0, generatedAt: Date.now() + 2000 };
  }
});

// ── M13-3 · M13-4 ──
test('M13-3: 중앙 등록부의 OME 연결 주소도 가림 재료 — 서버 목록 · 집계에는 그대로 없다', async () => {
  registry.importServers([{ id: 'ome1', type: 'ome', name: 'ome console', host: 'https://ome01.mgmt.example', username: 'root', password: 'x' }], 'merge');
  assert.ok(!M.fleetServers().some((s) => s.id === 'ome1'), '목록에는 없다');
  assert.ok(M.fleetAndMaterialServers().mat.some((s) => s.id === 'ome1'), '재료 목록에는 있다');
  await addPlace('ome01.mgmt.example console');
  restart();
  for (const user of [OP, OP_A]) {
    const r = await roomOf(user, W.room);
    assert.equal(r.statusCode, 200);
    assert.ok(!r.text.includes('ome01.mgmt.example'), `${user.username}: ${labelsOf(r.body).filter((l) => l.includes('console'))}`);
  }
});

test('M13-4: host 가 공백 · 보이지 않는 글자뿐인 원격 서버는 id(FQDN) 규칙으로 — 재료에 든다', async () => {
  const m = M.fleetMaterial([{ id: 'p-blank.mgmt.example', host: ' ' }, { id: 'p-zw.mgmt.example', host: '​' }, { id: 'svc-tag-like', host: '' }, { id: 'p-real.mgmt.example', host: 'real-host.mgmt.example' }]);
  assert.ok(m.hosts.includes('p-blank.mgmt.example') && m.hosts.includes('p-zw.mgmt.example'), JSON.stringify(m.hosts));
  assert.ok(!m.hosts.includes('svc-tag-like'), '주소처럼 보이지 않는 id 는 넣지 않는다(3회차 점검 5)');
  assert.ok(m.hosts.includes('real-host.mgmt.example') && !m.hosts.includes('p-real.mgmt.example'), 'host 가 있으면 host');
  RI.setCollectorServers('eb', 'kr', [WB('wbb1', 'wb-b-1.mgmt.example', 'To Be Filled By O.E.M.'), { id: 'p-blank.mgmt.example', name: 'pb', host: ' ', serviceTag: 'To Be Filled By O.E.M.', vcenterId: 'vc-a' }]);
  await addPlace('p-blank.mgmt.example node');
  restart();
  for (const user of [OP, OP_A]) assert.ok(!(await roomOf(user, W.room)).text.includes('p-blank.mgmt.example'), user.username);
  RI.clearCollectorServers('eb');
});

// ── W13-4 서버 ──
test('W13-4: 하나만 고쳐도 풀리는 곳은 순위와 무관하게 출처에 — 막힌 종류를 다 푸는 곳 · 둘 다 막혔으면 주소만 푸는 곳', async () => {
  const many = [];
  for (let c = 0; c < 11; c += 1) for (let i = 0; i < 5; i += 1) many.push({ id: `sh${c}-${i}`, host: `shared-${i}.mgmt.example`, remote: true, collectorId: `c${c}` });
  const solo = []; for (let i = 0; i < 3; i += 1) solo.push({ id: `x-${i}`, host: `solo-${i}.mgmt.example`, remote: true, collectorId: 'x' });
  const st = { hosts: new Set(), tags: new Set() };
  const without = await M.materialSources([...many, ...solo], st, null);
  assert.ok(!without.some((r) => r.source === 'collector:x'), '전제: x 는 주소 기여 12번째라 앞 10곳 밖');
  const withShort = await M.materialSources([...many, ...solo], st, null, { h: 3, t: 0 });
  assert.ok(withShort.some((r) => r.source === 'collector:x' && r.onlyBy.h === 3), 'x(그곳만 3 ≥ 담지 못한 3)는 싣는다');
  // 둘 다 막혔고 주소만 푸는 곳
  const tagged = many.map((s) => ({ ...s, serviceTag: `TAG${s.id.split('-')[1]}X` }));
  const both = await M.materialSources([...tagged, ...solo], st, null, { h: 3, t: 2 });
  assert.ok(both.some((r) => r.source === 'collector:x'), '주소만 푸는 곳(x)도 싣는다');
  const rsrc = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const cen = rsrc.slice(rsrc.indexOf('async function censusMaterial('), rsrc.indexOf('export function registerRack('));   // 64회차 R64S-1: 재료 읽기는 `censusMaterial` 로
  // 14회차 M14-1: 판정에 쓴 담지 못한 수는 출처를 고르는 **같은 흡수**(got)의 값 — 따로 읽은 전역 '마지막 흡수' 값(maskSeenCounts().short)이 아니다
  assert.ok(cen.includes('const sourcesFor = { h: Number(got.shortBy?.h) || 0, t: Number(got.shortBy?.t) || 0 };'), '같은 흡수의 값');
  assert.ok(cen.indexOf('const sourcesFor =') < cen.indexOf('materialSources(got.mat, st, pause, sourcesFor)') && cen.indexOf('await absorbFleet(null, { forceInv: true, out: got') < cen.indexOf('const sourcesFor ='), '흡수 뒤 · 출처 고르기 앞');
  assert.doesNotMatch(cen.slice(0, cen.indexOf('materialSources(got.mat, st, pause, sourcesFor)')), /maskSeenCounts\(\)/, '출처를 고르기 전에 전역 마지막 흡수 값을 읽지 않는다');
  assert.ok(cen.includes('short: c.short, sources, sourcesFor }'), '판정에 쓴 수를 그대로 싣는다');
  const census = await call('GET /tools/rack/mask-census', { user: ADMIN });
  assert.equal(census.statusCode, 200);
  assert.deepEqual(census.body.material.sourcesFor, { h: Number(census.body.material.short.h) || 0, t: Number(census.body.material.short.t) || 0 });
});

// ── 엑셀 ──
test('엑셀: 없는 · 범위 밖 전산실은 잠금을 쥔 동안에도 404(409 가 404 를 가리지 않는다) · 있는 전산실은 409', async () => {
  const holder = acquireExport('rack-xlsx', { user: { username: 'other' }, ip: '127.0.0.2', headers: {} });
  assert.ok(holder.ok);
  try {
    const miss = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: 'deadbeefdeadbeef' } });
    assert.equal(miss.statusCode, 404);
    const out = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN_A, params: { id: W.usRoom } });
    assert.equal(out.statusCode, 404, '범위 밖(us) — 존재를 흘리지 않는다');
    const busy = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: W.room } });
    assert.equal(busy.statusCode, 409);
  } finally { holder.release(); }
  const ok = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: W.room } });
  assert.equal(ok.statusCode, 200);
});

// 랙 실장도 — 2026-12-01 14회차(13회차 확정분 수정의 반증 — 3축 · 결함마다 2관점) 수정의 회귀.
//   R14L-1(높음 · 13회차가 만든 것): 법인 시리얼 색인 캐시가 맞으면 `corpSerials` 를 부르지 않아 '읽을 때 시리얼 기록 다시 채우기' 가 영영 돌지 않았다 —
//     꺼내기 앞에 `R.retrySeenBackfill()`. ⚠ 자기 점검(RACK_SELF_CHECK)이 corpSerials 를 불러 다시 채우기를 대신 돌리므로 그 시험은 자기 점검을 끄고 본다.
//   R14L-2: 캐시 상한을 넘으면 목록이 같은 요청에서 만든 법인을 스스로 밀어냈다(목록마다 거의 전부 다시) — 이 요청 법인(keep)은 버리지 않고 새 것을 담지 않는다 · 셈은 고유 키.
//   R14L-3: 바뀐 행이 없는 쓰기는 번호를 올리지 않는다(total_changes 차) · R14L-4: 늦게 끝난 옛 표의 만들기가 새 표 항목을 덮지 않는다.
//   R14L-5: 여러 큰 무리가 겹친 꼴의 상대 수 셈은 조각으로 양보한다(`partnersAsync` — 동기판과 같은 답).
//   M14-1: 포화 출처의 판정 수는 같은 흡수의 값(`rackR13fix1201` 소스 단언) · M14-2: 주소 몸에 글자 · 숫자가 없는 host 는 id 규칙으로 ·
//   M14-3: 범위 관리자의 시리얼 칸 검사에 볼 수 있는 OME 연결 주소도 · M14-4: 전산실 읽기 권한은 늘 셈한다 · P14-1: 불리언 표지만 싣던 지속 503 에 code.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';
import { openRawDb } from './_rawDb.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr14fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const { persistent503Body } = await import(`${S}/util/persistent503.js`);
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
const OP_A = U('op-a', 'operator', ['vc-a']); const OP_AB = U('op-ab', 'operator', ['vc-a', 'vc-b']);
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: 'vc-b', name: 'b', status: 'ok' }], hosts: [], vms: [] }; };
bumpSnap();
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
dc.addDatacenter({ id: 'us', name: 'US' }); dc.setVcenterDatacenter('vc-b', 'us');
RI.setCollectorServers('ca', 'kr', [{ id: 'ca-0', name: 'ca-0', host: 'esx-0.mgmt.corp.example', serviceTag: 'TAGCA0000', vcenterId: 'vc-a' }]);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const roomOf = async (user, room) => (await call('GET /tools/rack/room/:id', { user, params: { id: room } }));
const W = {};
const addPlace = async (label, extra = {}, where = 'kr') => {
  const k = where === 'kr' ? 'kr' : 'us';
  const u = W[`u_${k}`] = (W[`u_${k}`] || 0) + 1;
  const p = await okOp({ op: 'place.add', rackId: W[`${k}Rack`], rev: W[`${k}Rev`], place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label, ...extra } });
  W[`${k}Rev`] = p.rev; return p.id;
};
const withSelfCheck = async (on, fn) => {
  const prev = process.env.RACK_SELF_CHECK;
  if (on) process.env.RACK_SELF_CHECK = '1'; else delete process.env.RACK_SELF_CHECK;
  try { return await fn(); } finally { if (prev === undefined) delete process.env.RACK_SELF_CHECK; else process.env.RACK_SELF_CHECK = prev; }
};

test('준비 — 법인 둘(kr · us)', async () => {
  W.krSite = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S' })).id;
  W.krRoom = (await okOp({ op: 'room.add', siteId: W.krSite, name: 'R' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.krRoom, rev: 0, rack: { name: 'A', heightU: 42 } });
  W.krRack = k.id; W.krRev = k.rev;
  W.usSite = (await okOp({ op: 'site.add', corpId: 'us', name: 'US-S' })).id;
  W.usRoom = (await okOp({ op: 'room.add', siteId: W.usSite, name: 'US-R' })).id;
  const u = await okOp({ op: 'rack.add', roomId: W.usRoom, rev: 0, rack: { name: 'UA', heightU: 42 } });
  W.usRack = u.id; W.usRev = u.rev;
  for (let i = 0; i < 6; i += 1) await addPlace(`k${i}`, { serial: `KRSER${i}0Q` });
  for (let i = 0; i < 4; i += 1) await addPlace(`u${i}`, { serial: `USSER${i}0Q` }, 'us');
});

// ── R14L-1 ──
test('R14L-1: 열 때 시리얼 기록 채우기에 실패한 원장 — 원인이 풀리면 캐시가 맞아도 다음 조회가 다시 채워 판에만 남은 옛 시리얼을 가린다(자기 점검 끔 · 라우트 경로)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const real = Date.now;
  let ext = null;
  await withSelfCheck(false, async () => {
    try {
      // 옛 장비(시리얼 OLDSER77Q)를 놓고 뺀 뒤 다른 장비 이름에 그 시리얼을 적는다 — 그 시리얼은 판 · 시리얼 기록에만 남는다
      const old = await addPlace('old-dev', { serial: 'OLDSER77Q', kind: 'server' });
      W.krRev = (await okOp({ op: 'place.remove', id: old, rev: W.krRev })).rev;
      await addPlace('was OLDSER77Q swap');
      const view = async () => { const r = await roomOf(OP_A, W.krRoom); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.text.includes('OLDSER77Q'); };
      assert.equal(await view(), false, '전제: 정상 원장에서는 가린다');
      // 시리얼 기록을 비우고(업그레이드 직후처럼 판 표지도 지운다) 채우기를 트리거로 막은 채 다시 연다
      restart();
      ext = openRawDb(process.env.RACK_DB);
      ext.exec("DELETE FROM rack_serial_seen; DELETE FROM rack_meta WHERE k = 'seenKeys'; CREATE TRIGGER blk14 BEFORE INSERT ON rack_serial_seen BEGIN SELECT RAISE(ABORT, 'blocked-for-test'); END;");
      const warns = []; const cw = console.warn; console.warn = (...a) => warns.push(a.join(' '));
      try {
        await R.openRackDb();
        assert.equal(R.seenReady(), false, '전제: 열 때 채우기 실패');
        bumpSnap();
        assert.equal(await view(), true, '전제: 채우기 전(간격 안)에는 옛 시리얼이 재료에 없다(4회차부터 수용한 간격)');
        assert.equal(await view(), true, '전제: 같은 표로 캐시가 맞는다');
        const builds0 = M._corpIdxStateForTest().builds;
        assert.equal(await view(), true);
        assert.equal(M._corpIdxStateForTest().builds, builds0, '전제: 캐시에서 꺼냈다(corpSerials 를 부르지 않는 길)');
        ext.exec('DROP TRIGGER blk14');   // 실패 원인이 사라짐
        let skew = 0; Date.now = () => real() + skew;
        skew += 40_000;   // 첫 재시도 간격(30초) 뒤
        bumpSnap();
        assert.equal(await view(), false, '간격이 지난 다음 조회가 다시 채운다(13회차 판: 22분이 지나도 원문)');
        assert.equal(R.seenReady(), true);
      } finally { console.warn = cw; }
      assert.ok(warns.some((w) => w.includes('시리얼 기록')), '실패는 경고로 남는다');
    } finally { Date.now = real; try { ext?.close(); } catch { /* */ } }
  });
});

test('R14L-1 배선: 캐시는 꺼내기 앞에 다시 채우기를 부른다 · corpSerials 는 원장을 읽기 앞에서', () => {
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  const cs = mat.slice(mat.indexOf('export async function corpSerialIndex('), mat.indexOf('export function _corpIdxStateForTest('));
  const iRetry = cs.indexOf('await R.retrySeenBackfill();'); const iHit = cs.indexOf('const hit = _corpIdx.get(c);');
  assert.ok(iRetry > 0 && iHit > iRetry, '꺼내기 앞');
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  const fn = db.slice(db.indexOf('export async function corpSerials('), db.indexOf('export async function corpSerials(') + 400);
  assert.ok(fn.indexOf('retrySeenWith(db);') > 0 && fn.indexOf('retrySeenWith(db);') < fn.indexOf('db.prepare('), '원장을 읽기 앞');
});

// ── R14L-2 ──
test('R14L-2: 캐시 상한 — 목록은 같은 요청에서 만든 법인을 밀어내지 않는다(담긴 쪽 고정 · 다음 목록은 담지 못한 법인만 다시) · 혼자 넘는 법인은 담지 않는다 · 셈은 고유 키', async () => {
  restart(); bumpSnap();
  await call('GET /tools/rack', { user: OP_A });   // 상한 없이 두 법인을 담아 크기를 잰다
  const s0 = M._corpIdxStateForTest();
  assert.deepEqual([...s0.corps].sort(), ['kr', 'us']);
  const kr = M.corpIdxUnits(await M.corpSerialIndex('kr')); const us = M.corpIdxUnits(await M.corpSerialIndex('us'));
  assert.equal(s0.n, kr + us, '셈은 색인 고유 키');
  M._setCorpIdxMaxForTest(kr + us - 1);
  try {
    restart(); bumpSnap();
    await R.openRackDb();   // 다시 열기(핸들 번호)가 첫 목록 도중에 일어나 그 목록이 다시 읽지 않게 — 운영은 기동 때 연다
    const b0 = M._corpIdxStateForTest().builds;
    const l1 = await call('GET /tools/rack', { user: OP_A });
    assert.equal(l1.statusCode, 200);
    const s1 = M._corpIdxStateForTest();
    assert.equal(s1.builds - b0, 2);
    assert.deepEqual(s1.corps, ['kr'], '먼저 담긴 법인(kr)을 같은 요청의 us 가 밀어내지 않는다 — us 는 담지 않는다');
    await call('GET /tools/rack', { user: OP_A });
    const s2 = M._corpIdxStateForTest();
    // 20회차 R20L-1: 원장이 그대로면 합친 색인 캐시(법인 쓰기 번호 묶음 키)가 답한다 — 담지 못한 법인도 다시 만들지 않는다(19회차 판: 하나 · 13회차 판: 둘 다)
    assert.equal(s2.builds - s1.builds, 0, '원장이 그대로인 다음 목록은 법인 색인을 다시 만들지 않는다');
    assert.deepEqual(s2.corps, ['kr']);
    M._dropAllIdxForTest();   // 합친 캐시가 빠져도(다른 법인 목록 묶음 등) 담지 못한 법인 하나만 다시(14회차 검사 유지)
    await call('GET /tools/rack', { user: OP_A });
    assert.equal(M._corpIdxStateForTest().builds - s2.builds, 1, '합친 캐시 없이도 담지 못한 법인 하나만 다시 만든다(13회차 판: 둘 다)');
    assert.deepEqual(M._corpIdxStateForTest().corps, ['kr']);
    // 혼자 상한을 넘는 법인은 담지 않는다
    M._setCorpIdxMaxForTest(Math.min(kr, us) - 1);
    restart(); bumpSnap(); await R.openRackDb();
    await call('GET /tools/rack', { user: OP_A });
    assert.deepEqual(M._corpIdxStateForTest().corps, [], '둘 다 혼자 넘는다');
  } finally { M._setCorpIdxMaxForTest(null); }
});

test('R14L-2: 두 법인을 보는 범위 계정 — 한 요청이 법인 하나씩 · 묶음으로 따로 불러도 같은 요청의 법인을 밀어내지 않고, 담지 못한 법인도 요청 안에서는 한 번만 만든다', async () => {
  restart(); bumpSnap(); await R.openRackDb();
  await call('GET /tools/rack', { user: OP_AB });
  const kr = M.corpIdxUnits(await M.corpSerialIndex('kr')); const us = M.corpIdxUnits(await M.corpSerialIndex('us'));
  M._setCorpIdxMaxForTest(kr + us - 1);
  try {
    restart(); bumpSnap(); await R.openRackDb();
    const b0 = M._corpIdxStateForTest().builds;
    const l1 = await call('GET /tools/rack', { user: OP_AB });   // 데이터센터 · 전산실마다 forCorp(kr) · forCorp(us) + 랙 종류 forCorps([kr, us])
    assert.equal(l1.statusCode, 200);
    const s1 = M._corpIdxStateForTest();
    assert.equal(s1.builds - b0, 2, '요청 안에서 법인마다 한 번(담지 못한 us 도)');
    assert.deepEqual(s1.corps, ['kr'], '먼저 담긴 kr 을 같은 요청의 us 호출이 밀어내지 않는다');
    await call('GET /tools/rack', { user: OP_AB });
    assert.equal(M._corpIdxStateForTest().builds - s1.builds, 0, '다음 목록은 합친 색인 캐시가 답한다(20회차 R20L-1 — 19회차 판: 담지 못한 us 하나)');
    const s2 = M._corpIdxStateForTest();
    M._dropAllIdxForTest();
    await call('GET /tools/rack', { user: OP_AB });
    assert.equal(M._corpIdxStateForTest().builds - s2.builds, 1, '합친 캐시 없이도 담지 못한 us 하나만');
  } finally { M._setCorpIdxMaxForTest(null); }
});

test('R14L-2: 상한에서 버리는 쪽은 이 요청이 읽지 않는 오래된 법인', async () => {
  restart(); bumpSnap();
  const kr = M.corpIdxUnits(await M.corpSerialIndex('kr')); const us = M.corpIdxUnits(await M.corpSerialIndex('us'));
  M._setCorpIdxMaxForTest(Math.max(kr, us));
  try {
    M._dropIndexForTest();
    await M.corpSerialIndex('kr');
    await M.corpSerialIndex('us', { keep: new Set(['us']) });
    assert.deepEqual(M._corpIdxStateForTest().corps, ['us'], 'kr(이 요청 밖 · 가장 오래됨)을 버리고 us 를 담는다');
    await M.corpSerialIndex('kr', { keep: new Set(['kr', 'us']) });
    assert.deepEqual(M._corpIdxStateForTest().corps, ['us'], '둘 다 이 요청 몫이면 새 것(kr)을 담지 않는다');
  } finally { M._setCorpIdxMaxForTest(null); }
});

test('R14L-2: 혼자 상한을 넘는 법인은 담지 않을 뿐 — 담긴 다른 법인을 밀어내지 않는다', async () => {
  restart(); bumpSnap();
  const kr = M.corpIdxUnits(await M.corpSerialIndex('kr')); const us = M.corpIdxUnits(await M.corpSerialIndex('us'));
  assert.ok(kr > us, `전제: kr(${kr}) > us(${us})`);
  M._setCorpIdxMaxForTest(us);
  try {
    M._dropIndexForTest();
    await M.corpSerialIndex('us');
    assert.deepEqual(M._corpIdxStateForTest().corps, ['us']);
    await M.corpSerialIndex('kr');   // 혼자 넘는다
    assert.deepEqual(M._corpIdxStateForTest().corps, ['us'], 'kr 를 담으려고 us 를 버리지 않는다');
  } finally { M._setCorpIdxMaxForTest(null); }
});

// ── R14L-3 ──
test('R14L-3: 바뀐 행이 없는 쓰기(같은 이름 · 같은 값 고치기)는 법인 번호를 올리지 않는다 · 바뀐 쓰기는 올린다', async () => {
  const m0 = R.ledgerMark();
  const same = await okOp({ op: 'room.rename', id: W.krRoom, name: 'R' });
  assert.equal(same.unchanged, true, '전제');
  const site = await okOp({ op: 'site.rename', id: W.krSite, name: 'S' });
  assert.equal(site.unchanged, true, '전제');
  assert.equal(R.ledgerChanged(m0, ['kr']), false, '같은 이름은 번호 그대로');
  assert.equal(R.ledgerChanged(m0, null), false);
  const r = await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.krRoom } });
  const p = r.body.places.find((x) => x.label === 'k0');
  const upd = await okOp({ op: 'place.update', id: p.id, rev: W.krRev, place: { label: 'k0' } });
  if (upd.rev != null) W.krRev = upd.rev;
  assert.equal(upd.unchanged, true, '전제: 같은 값 고치기');
  assert.equal(R.ledgerChanged(m0, ['kr']), false, '같은 값 고치기도 그대로');
  await okOp({ op: 'room.rename', id: W.krRoom, name: 'R14' });
  assert.equal(R.ledgerChanged(m0, ['kr']), true, '바뀐 쓰기는 올린다');
  assert.equal(R.ledgerChanged(m0, ['us']), false);
  await okOp({ op: 'room.rename', id: W.krRoom, name: 'R' });
});

// ── R14L-4 ──
test('R14L-4: 늦게 끝난 옛 표의 만들기는 더 새 표의 캐시 항목을 덮지 않는다', async () => {
  restart(); bumpSnap();
  await R.corpSerials('kr');   // 원장 열기
  const oldLabel = R.ledgerCorpLabel('kr');
  let release; const gate = new Promise((r) => { release = r; });
  let held = false;
  const slowPause = async () => { if (!held) { held = true; await gate; } };
  const slow = M.corpSerialIndex('kr', { label: oldLabel, pause: slowPause });   // 옛 표로 만드는 중 — 첫 양보에서 멈춘다
  await new Promise((r) => setImmediate(r));
  assert.ok(held, '전제: 옛 표 만들기가 멈췄다');
  await addPlace('r14l4-new', { serial: 'NEWSER44Q' });   // 그 법인 쓰기 → 표가 바뀐다
  const newLabel = R.ledgerCorpLabel('kr');
  assert.notEqual(newLabel, oldLabel);
  const fresh = await M.corpSerialIndex('kr', { label: newLabel });
  assert.ok([...fresh.set].some((k) => k.toLowerCase().includes('newser44q')), '새 표 색인에는 새 시리얼');
  assert.equal(M._corpIdxStateForTest().labels.kr, newLabel);
  release(); await slow;
  assert.equal(M._corpIdxStateForTest().labels.kr, newLabel, '옛 표가 새 표 항목을 덮지 않는다');
  const b = M._corpIdxStateForTest().builds;
  await M.corpSerialIndex('kr', { label: newLabel });
  assert.equal(M._corpIdxStateForTest().builds, b, '다음 요청은 다시 만들지 않는다');
});

// ── R14L-5 ──
test('R14L-5: 여러 큰 무리 꼴 — partnersAsync 는 동기판과 같은 답이고, 합집합 셈 도중 양보한다', async () => {
  // 큰 무리 셋(각 6,000대)이 서로 다르게 겹치고, 장비마다 무리 조합이 다르다(합집합 셈 하나가 4,096개를 넘는다)
  const byKey = new Map();
  const ids = Array.from({ length: 12000 }, (_, i) => `d${String(i).padStart(5, '0')}`);
  byKey.set('A', new Set(ids.slice(0, 6000)));
  byKey.set('B', new Set(ids.slice(3000, 9000)));
  byKey.set('C', new Set(ids.slice(6000, 12000)));
  for (let i = 0; i < 40; i += 1) byKey.set(`p${i}`, new Set([ids[i * 97], ids[11999 - i * 89]]));
  const sync = R._sharedGroupsForTest(byKey); const asy = R._sharedGroupsForTest(byKey);
  let pauses = 0; const pause = async () => { pauses += 1; };
  const sample = [ids[0], ids[3200], ids[5999], ids[6500], ids[11999], ids[97], ids[11999 - 89], ids[9600]];
  for (const id of sample) {
    for (const n of [0, 1, 20, Infinity]) assert.deepEqual(await asy.partnersAsync(id, n, pause), sync.partners(id, n), `${id} n=${n}`);
  }
  assert.ok(pauses > 0, '합집합 셈이 4,096개마다 멈춘다');
  // 라우트는 비동기판을 쓴다(관리자 전산실 조회)
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  // 15회차 X15-1: 상대 id · 위치 글은 양보 앞(동기) · 상대 수만 양보하며 센다(행동은 rackR15fix1202 X15-1 · X15-4)
  assert.ok(src.includes('dupIds.set(p.id, { ids: shared.idsOf(p.id, SERIAL_DUP_SHOW), total: 0 });') && src.includes('d.total = await shared.totalAsync(id, dp);'));
});

// ── M14-2 ──
test('M14-2: host 에 주소 몸(글자 · 숫자)이 없으면 id(FQDN) 규칙으로 — 그 값이 가림 바늘이 되지 않는다', () => {
  for (const h of ['https://', '-', ':443', '[]', '  ', '​', '_', 'http://:8443/']) {
    assert.equal(M._hostOfServerForTest({ host: h, id: 'idrac-9.mgmt.corp' }), 'idrac-9.mgmt.corp', JSON.stringify(h));
    assert.equal(M._hostOfServerForTest({ host: h, id: 'TAGONLY9' }), '', `${JSON.stringify(h)} — 주소 같지 않은 id 는 넣지 않는다`);
  }
  for (const h of ['https://esx1.corp/x', '10.0.0.5:443', '[fe80::1]', 'bmc7']) assert.notEqual(M._hostOfServerForTest({ host: h, id: 'idrac-9.mgmt.corp' }), 'idrac-9.mgmt.corp', h);
});

// ── M14-3 ──
test('M14-3: 범위 관리자의 시리얼 칸 검사 — 그 관리자가 볼 수 있는 OME 연결 주소는 거절 · 볼 수 없는 OME 주소는 다른 주소와 같게(오라클 없음)', async () => {
  registry.importServers([
    { id: 'ome-a', type: 'ome', name: 'ome a', host: 'https://ome-a14.mgmt.example', username: 'root', password: 'x', vcenterId: 'vc-a' },
    { id: 'ome-b', type: 'ome', name: 'ome b', host: 'https://ome-b14.mgmt.example', username: 'root', password: 'x', vcenterId: 'vc-b' },
  ], 'merge');
  bumpSnap();
  const tryAdd = async (serial) => {
    const u = W.u_kr = (W.u_kr || 0) + 1;
    const r = await op({ op: 'place.add', rackId: W.krRack, rev: W.krRev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label: `m143-${u}`, serial } }, ADMIN_A);
    if (r.statusCode === 200) W.krRev = r.body.rev;
    return r.statusCode;
  };
  assert.equal(await tryAdd('ome-a14.mgmt.example'), 400, '볼 수 있는 OME 연결 주소는 거절(13회차 판: 200)');
  const out = await tryAdd('ome-b14.mgmt.example');
  const never = await tryAdd('never-seen14.mgmt.example');
  assert.equal(out, never, '볼 수 없는 OME 주소와 없는 주소는 같은 답(S7-1 — 범위 밖 등록 여부를 흘리지 않는다)');
  assert.equal(never, 200, '전제: 없는 주소는 저장된다');
  // 전체 범위 관리자는 함대 색인으로 본다(OME 포함 — 13회차 M13-3)
  const u = W.u_kr = (W.u_kr || 0) + 1;
  const full = await op({ op: 'place.add', rackId: W.krRack, rev: W.krRev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label: `m143-full-${u}`, serial: 'ome-b14.mgmt.example x' } }, ADMIN);
  assert.equal(full.statusCode, 400, '전체 범위 관리자에게는 범위 밖 OME 도 거절');
});

// ── M14-4 ──
test('M14-4 배선: 전산실 읽기 권한은 법인을 찾았는지와 무관하게 늘 셈한다(단락 평가 없음)', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const f = src.slice(src.indexOf('async function readableRoomCorp('), src.indexOf('async function roomView('));
  assert.ok(f.includes('acc = accessOf(req)') && f.includes('const readable = canRead(acc, corpId);') && f.includes('return corpId && readable ? corpId : \'\';'), f);
  const rv = src.slice(src.indexOf('async function roomView('), src.indexOf('async function roomViewOf('));
  assert.ok(rv.includes('await readableRoomCorp(req, roomId, acc)'), '전산실 조회는 셈한 권한을 넘긴다');
});

// ── P14-1 · 15회차 T15-1 · 16회차 T16-1 ──
test('P14-1 · T15-1 · T16-1: 지속 503(못 읽음)은 판정 규칙이 알아보는 표지를 싣는다 — 생산 응답 · 상태 객체(+ Error 글) · 소비처 · 예외는 문장 지문과 이유로', async () => {
  const { unmarkedPersistent503 } = await import('./_scan503.js');
  // 예외(사람이 판단한 것) — **파일이 아니라 문장 지문**(16회차 T16-1 E1 · E2: 파일 단위 예외는 그 파일 안의 새 지속 503 을 통과시켰다)
  const ALLOW = [
    ['bmusage/onboard/keyStore.js', "obj { ok: false, code: 'SECRETS_POLICY_UNAVAILABLE', status: 503", 'SECRETS_POLICY_UNAVAILABLE — 비밀 저장 정책 잠금(쓰기 거절 · 별도 규약)'],
    ['bmusage/onboard/onboardRun.js', "obj { ok: false, code: 'SECRETS_POLICY_UNAVAILABLE', status: 503", '위와 같다'],
    ['keyvault/own.js', "obj { status: 503, code: 'SECRETS_POLICY_UNAVAILABLE'", '위와 같다(키볼트 — 저장 거절)'],
    ['routes/api/hardwareGpu.js', "json { ok: false, error: 'unavailable', code: 'metrics-db-unavailable'", '이력 DB 열기 실패(잠시 뒤 다시 — 일시)'],
    ['routes/api/xferSpeed.js', 'json { ok: false, reason: `Ping 기록을 읽지 못했습니다', 'Ping 기록 DB 읽기 예외(잠금 · 바쁨일 수 있다 — 일시)'],
    ['routes/api/xferSpeed.js', 'json { ok: false, reason: `측정 기록을 읽지 못했습니다', '측정 기록 DB 읽기 예외(위와 같다)'],
    ['routes/publicApiActions.js', "json { ok: false, error: 'unavailable', code: 'unavailable', reason: '쓰기 요청 저장소를 읽을 수 없습니다", '연동 키(외부 프로그램)의 요청 상태 조회 — 공개 계약(docs/API-PUBLIC.md 503 unavailable = 잠시 뒤 재시도) · DB 잠금일 수 있다(일시) · 포탈 화면이 읽지 않는다'],
    ['agent/linkCheckWorker.js', 'obj (`중앙이 통신 점검 설정 파일을 읽지 못했습니다', '엣지 워커 안의 오류 객체 — HTTP 응답이 아니다(중앙의 503 사유를 기록에 옮긴다)'],
    ['agent/svcStatusWorker.js', 'obj (`중앙이 ${b.reason', '위와 같다(서비스 상태 워커)'],
    ['security/credentialStore.js', 'obj (`통합 계정 파일(credentials.json)을 읽지 못하는 상태', '소비처(routes/api/credentials.js)가 400 으로 보낸다 — 다시 시도 없음 · 사유는 화면까지'],
  ];
  const hits = unmarkedPersistent503(new URL('../src/', import.meta.url).pathname);
  const allowed = (h) => ALLOW.some(([f, has]) => h.startsWith(`${f}:`) && h.includes(has));
  const bad = hits.filter((h) => !allowed(h));
  assert.deepEqual(bad, [], '못 읽음 503 에 표지가 없다 — code 를 싣거나(지속) 소비처가 옮기게(`...codeOf503(r)`) 하거나 이유를 적어 예외에 넣는다(일시)');
  for (const [f, has] of ALLOW) assert.ok(hits.some((h) => h.startsWith(`${f}:`) && h.includes(has)), `예외가 실제 자리를 가리킨다(낡은 예외 없음): ${f} ${has}`);
  // 15회차 P15-1: 웹 GET 의 남은 두 곳(스토리지 사용량 보고표 · 백업 관리 창 — 맥락 함수의 상태 객체) — 글자 세기는 주석을 지운 원문으로(16회차 T16-1 P1b)
  const su = stripComments(fs.readFileSync(new URL('../src/routes/api/storageUsage.js', import.meta.url), 'utf8'));
  assert.equal(su.split("code: 'registryUnreadable', registryUnreadable: true").length - 1, 2, '보고표 · 엑셀 둘 다');
  const bm = stripComments(fs.readFileSync(new URL('../src/routes/api/backupManage.js', import.meta.url), 'utf8'));
  assert.ok(bm.includes("status: 503, code: 'registryUnreadable' };"), '맥락 함수가 표지를 싣는다');
  assert.equal(bm.split('if (ctx.error) return res.status(ctx.status).json({ ok: false, reason: ctx.error, ...(ctx.code ? { code: ctx.code } : {}) });').length - 1, 5, '맥락을 쓰는 라우트 다섯이 표지를 넘긴다');
  assert.ok(!/ctx\.error\)\s*return res\.status\(ctx\.status\)\.json\(\{ ok: false, reason: ctx\.error \}\)/.test(bm), '표지를 버리는 응답 없음');
  for (const c of ['holdsUnreadable', 'registryUnreadable', 'settingsUnreadable', 'datacentersUnreadable', 'prefsUnreadable']) assert.ok(persistent503Body({ code: c }), c);
});

// ── 16회차 T16-1: 훑기 자체의 합성 꼴(헛통과 막기 — 15회차 판은 15꼴을 모두 놓쳤다) ──
test('T16-1 · F3 · F18-5: 훑기는 소비처의 code 버림 · 깃발 바꾸기 · 503 을 다른 상태로 바꾸기 · 안쪽 code · send · statusCode · Error 글 · 어휘를 잡고, 옮기는 꼴은 통과시킨다', async () => {
  const { unmarkedPersistent503 } = await import('./_scan503.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan503-'));
  try {
    const BAD = {
      consumerDrop: "x(); if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.reason });",
      consumerFlag: "x(); if (!r.ok) return res.status(r.status || 400).json({ ok: false, reason: r.reason, ...(r.code ? { [r.code]: true } : {}) });",
      innerCode: "x(); return res.status(503).json({ ok: false, reason: '파일을 읽지 못했습니다', detail: { code: 'registryUnreadable' } });",
      send: "x(); return res.status(503).send({ ok: false, reason: '설정을 읽지 못했습니다' });",
      statusCode: "x(); res.statusCode = 503; res.json({ ok: false, reason: '등록부를 읽을 수 없습니다' });",
      thrown: "x(); if (bad) throw Object.assign(new Error('목록 파일을 읽지 못했습니다'), { status: 503 });",
      vocabCorrupt: "x(); return { ok: false, status: 503, reason: '저장 파일이 손상돼 쓰지 않습니다' };",
      vocabFlag: "x(); return res.status(503).json({ ok: false, reason: '없음', storeUnreadable: !!err });",
      // 17회차 F3: 503 을 다른 상태로 바꾸는 소비처 — 표지를 옮겨도 머리가 붙지 않는다(옛 판은 codeOf503 만 보고 통과)
      maps502: "x(); res.status(e.status === 404 ? 404 : 502).json({ error: e.message, ...codeOf503(e) });",
      maps503Drop: "x(); res.status(r.status === 503 ? 503 : 400).json({ ok: false, reason: r.reason });",
      // 18회차 F18-5: 글자가 아니라 값으로 — '503' 글자가 있어도 503 을 502 로 · 선택 연결 · Number() 감싸기
      bad503to502: "x(); res.status(e.status === 503 ? 502 : e.status).json({ error: e.message, ...codeOf503(e) });",
      badOptChain502: "x(); res.status(e?.status === 404 ? 404 : 502).json({ error: e.message, ...codeOf503(e) });",
      badNumberWrap: "x(); res.status(Number(e.status) === 404 ? 404 : 502).json({ error: e.message, ...codeOf503(e) });",
      badOptDrop: "x(); res.status(e?.status === 503 ? 503 : 500).json({ ok: false, reason: e.message });",
    };
    const GOOD = {
      fwdHelper: "x(); if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.reason, ...codeOf503(r) });",
      fwdSpread: "x(); if (!r.ok) return res.status(r.status).json({ ...r });",
      fwdBody: "x(); if (!r.ok) return res.status(r.status).json(r.body);",
      fwdCode: "x(); if (!r.ok) return res.status(r.status).json({ ok: false, reason: r.reason, code: r.code });",
      markedTop: "x(); return res.status(503).json({ ok: false, code: 'registryUnreadable', reason: '등록부를 읽지 못했습니다' });",
      markedBody: "x(); return { status: 503, body: { ok: false, code: 'registry-unreadable', reason: '등록부를 읽지 못했습니다' } };",
      thrownMarked: "x(); throw Object.assign(new Error('목록 파일을 읽지 못했습니다'), { status: 503, code: 'holdsUnreadable' });",
      transient: "x(); return res.status(503).json({ ok: false, code: 'ledgerBusy', reason: '바쁩니다 — 잠시 뒤 다시' });",
      maps503Fwd: "x(); res.status(e.status === 404 ? 404 : e.status === 503 ? 503 : 502).json({ error: e.message, ...codeOf503(e) });",
      passOr: "x(); res.status(r.status || 400).json({ ok: false, reason: r.reason, ...codeOf503(r) });",
      good404thenPass: "x(); res.status(e.status === 404 ? 404 : e.status || 500).json({ error: e.message, ...codeOf503(e) });",
      goodRange: "x(); res.status(e.status >= 400 ? e.status : 500).json({ error: e.message, ...codeOf503(e) });",
      goodTernary: "x(); res.status(e.status ? e.status : 500).json({ error: e.message, ...codeOf503(e) });",
      goodNullish: "x(); res.status(e.status ?? 500).json({ error: e.message, ...codeOf503(e) });",
      goodOptCode: "x(); res.status(e?.status === 409 ? 409 : e?.status === 503 ? 503 : 500).json({ ok: false, code: e?.code || null, reason: e.message });",
      // 4xx 로 바꾸는 사상은 통과(결정 — 웹이 다시 보내지 않고 사유를 보인다 · 503 표지는 잃는다 · rack.md 18회차)
      maps400: "x(); res.status(r.status === 409 ? 409 : 400).json({ ok: false, reason: r.reason });",
    };
    for (const [k, v] of [...Object.entries(BAD), ...Object.entries(GOOD)]) fs.writeFileSync(path.join(dir, `${k}.js`), `// ${k}\n${v}\n`);
    const hits = unmarkedPersistent503(dir);
    for (const k of Object.keys(BAD)) assert.ok(hits.some((h) => h.startsWith(`${k}.js:`)), `잡아야 한다: ${k} — ${JSON.stringify(hits)}`);
    for (const k of Object.keys(GOOD)) assert.ok(!hits.some((h) => h.startsWith(`${k}.js:`)), `통과해야 한다: ${k} — ${JSON.stringify(hits)}`);
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } }
});

test('F18-5: 상태 식 값 계산 — X.status 자리에 503 · 숫자와 연산자만 계산 · 그 밖은 판정 못 함(임의 코드 실행 없음)', async () => {
  const { _scan503ForTest: T } = await import('./_scan503.js');
  const f = T.status503Of;
  assert.equal(f('e.status', 'e'), 503);
  assert.equal(f('e?.status === 404 ? 404 : 502', 'e'), 502);
  assert.equal(f('Number(e.status) === 404 ? 404 : 502', 'e'), 502);
  assert.equal(f('e.status === 503 ? 502 : e.status', 'e'), 502);
  assert.equal(f('e.status >= 400 ? e.status : 500', 'e'), 503);
  assert.equal(f('e.status ?? 500', 'e'), 503);
  assert.equal(f('e.status || st', 'e'), null);                         // 변수 — 판정 못 함
  assert.equal(f('e.status || process.exit(1)', 'e'), null);            // 글자가 남으면 계산하지 않는다
  assert.equal(f("e.status || require('x')", 'e'), null);
  assert.equal(f('$e.status === 404 ? 404 : 500', '$e'), 500);          // $ 이름
});

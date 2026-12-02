// 랙 실장도 — 2026-12-02 16회차(15회차 확정분 수정의 반증 — 2축 · 결함마다 2관점) 수정의 회귀.
//   K16-1: 관리자 판본도 원장 표식으로 한 시점(같은 흡수 차례를 함께 탄 쓰기가 getRoom 과 placedSerialIndex 사이 — 마이크로태스크 — 에 끼었다 · 그 전부터)
//   K16-4: 자기 점검의 원문 꼴 대조를 행동으로(소스 글자 단언만이었다) · K16-5: 합집합 메모를 셈 횟수로 · K16-6: 셈 단위가 꼴 **항목** 수인지(키 하나에 꼴 여럿)
//   M16-1: 짧은 정상 관리 주소(bmc · r01 · kr1)는 재료다 — 실제 조회 계정 라우트에서 가린다 · 기록 관리가 지울 후보로 내놓지 않는다(15회차 수정이 만든 것).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr16fix-'));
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
const OP_A = U('op-a', 'operator', ['vc-a']);
const VCS = ['a', 'b', 'c', 'p'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
for (const [c, v] of [['kr', 'a'], ['us', 'b'], ['c3', 'c'], ['px', 'p']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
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

test('준비 — 법인 kr · us · c3', async () => {
  for (const [c, p] of [['kr', 'k'], ['us', 'u'], ['c3', 'c']]) await corpWith(c, 3, p);
});

// ── M16-1 ──
test('M16-1: 짧은 정상 관리 주소(bmc · r01 · kr1 · https://n07:8443/redfish/v1)가 든 이름은 조회 계정에 가린다 · 기록 관리가 지울 후보로 내놓지 않는다', async () => {
  // id 에 점 · 콜론이 없는 원격 서버 — 15회차 판은 이 host 들을 자리표시로 보고 id 규칙으로 넘겨 재료가 아주 빠졌다
  RI.setCollectorServers('cm16', 'kr', [
    { id: 'cm16-a', name: 'cm16-a', host: 'bmc', serviceTag: 'TAGM16A01', vcenterId: 'vc-a' },
    { id: 'cm16-b', name: 'cm16-b', host: 'https://r01:8443', serviceTag: 'TAGM16B01', vcenterId: 'vc-a' },
    { id: 'cm16-c', name: 'cm16-c', host: 'kr1', serviceTag: 'TAGM16C01', vcenterId: 'vc-a' },
    { id: 'cm16-d', name: 'cm16-d', host: 'https://n07:8443/redfish/v1', serviceTag: 'TAGM16D01', vcenterId: 'vc-a' },
    { id: 'cm16-e', name: 'cm16-e', host: 'N/A', serviceTag: 'TAGM16E01', vcenterId: 'vc-a' },   // 자리표시 — 재료가 아니다(id 도 주소 꼴이 아니라 없음)
  ]);
  bumpSnap();
  const LABELS = ['bmc 콘솔', 'r01 서버', 'kr1 본체', 'n07 노드'];
  for (const l of LABELS) await addPlace('kr', { label: l });
  await addPlace('kr', { label: 'N/A 자리 · na 표기' });
  bumpSnap();
  const r = await roomOf(OP_A, W.kr.room);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const shown = r.body.places.map((p) => p.label);
  for (const w of ['bmc', 'r01', 'kr1', 'n07']) assert.ok(!shown.some((l) => new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`, 'i').test(l)), `'${w}' 원문이 조회 계정에 없다: ${JSON.stringify(shown)}`);
  assert.ok(shown.includes('N/A 자리 · na 표기'), `자리표시 host 는 가림 바늘이 아니다(흔한 글을 가리지 않는다): ${JSON.stringify(shown)}`);
  // 관리자 기록 관리 — 지금 등록부의 짧은 주소를 '지울 후보' 로 내놓지 않는다(지우면 노출 — 반증 재현)
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(seen.statusCode, 200, JSON.stringify(seen.body));
  const stale = new Set(seen.body.stale.map((x) => x.key));
  for (const k of ['bmc', 'kr1']) assert.ok(!stale.has(k), `${k} 는 지금 값(지울 후보 아님) — ${JSON.stringify(seen.body.stale.slice(0, 10))}`);
  assert.ok(![...stale].some((k) => /r01|n07/.test(k)), `주소 꼴(r01 · n07)도 지금 값: ${JSON.stringify(seen.body.stale.slice(0, 10))}`);
});

// ── K16-4 ──
async function onePlaceRoom(corp, serial, extraSerials) {
  const site = (await okOp({ op: 'site.add', corpId: corp, name: `S4-${serial}` })).id;
  const room = (await okOp({ op: 'room.add', siteId: site, name: 'R4' })).id;
  const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: 'K4', heightU: 42 } });
  const p = await okOp({ op: 'place.add', rackId: k.id, rev: k.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'x', serial, ...(extraSerials ? { extraSerials } : {}) } });
  return p.id;
}
test('K16-4: 자기 점검은 행동으로 — 번호를 올리지 않은 SQL 쓰기로 ⓐ 키는 같고 원문 꼴만 다른 캐시 · ⓑ 키 수는 같고 키가 다른 캐시를 던진다', async () => {
  restart(); bumpSnap(); await R.openRackDb();
  const pid = await onePlaceRoom('us', 'A-101');
  M._dropIndexForTest();
  const ix = await M.corpSerialIndex('us');
  assert.deepEqual([...(ix.shapes.get('a101') || [])], ['1,'], '전제: 캐시의 원문 꼴');
  const label = R.ledgerCorpLabel('us');
  const db = await R.openRackDb();
  // ⓐ
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('A1-01', pid);
  assert.equal(R.ledgerCorpLabel('us'), label, '전제: 번호를 올리지 않은 쓰기');
  await assert.rejects(M.corpSerialIndex('us'), /자기 점검/, 'ⓐ 키 같고 꼴만 다름');
  await R._resyncForTest();
  // ⓑ — 키 수는 같고 키가 다르다(13회차 L13-1 의 행동 시험은 키를 하나 더하는 꼴만 봤다)
  M._dropIndexForTest();
  const ix2 = await M.corpSerialIndex('us');
  const before = ix2.set.size;
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('B1-01', pid);
  db.prepare('UPDATE rack_serial_seen SET key = ? WHERE corp_id = ? AND key = ?').run('b101', 'us', 'a101');
  assert.equal(M.corpTagIndexOf(await R.corpSerials('us')).set.size, before, '전제: 키 수는 같다');
  await assert.rejects(M.corpSerialIndex('us'), /자기 점검/, 'ⓑ 키 수 같고 키가 다름');
  await R._resyncForTest();
  M._dropIndexForTest();
});

// ── K16-6 ──
test('K16-6: 캐시 셈 단위 = 고유 키 + 원문 꼴 **항목** 수 — 키 하나에 꼴이 셋(주 시리얼 + 추가 시리얼)이면 셋을 센다', async () => {
  restart(); bumpSnap(); await R.openRackDb();
  await onePlaceRoom('c3', 'Z-707', ['Z7-07', 'Z70-7']);   // 같은 키 z707 · 꼴 셋(같은 장비라 겹침 거절 없음)
  M._dropIndexForTest();
  const ix = await M.corpSerialIndex('c3');
  const g = ix.shapes.get('z707');
  assert.equal(g?.size, 3, `전제: 키 하나에 꼴 셋 — ${JSON.stringify([...(g || [])])}`);
  let entries = 0; let keysWithShapes = 0; for (const x of ix.shapes.values()) { entries += x.size; keysWithShapes += 1; }
  assert.ok(entries > keysWithShapes, '전제: 꼴 항목 수 ≠ 꼴 있는 키 수');
  assert.equal(M.corpIdxUnits(ix), ix.set.size + entries, '항목을 센다(꼴 있는 키 수가 아니다 — 변이 MA8)');
  assert.equal(M._corpIdxStateForTest().n, M.corpIdxUnits(ix), '캐시 셈 = 단위');
});

// ── K16-5 ──
test('K16-5: 합집합 셈은 무리 조합마다 한 번 — 동기판 · 비동기판 각자 메모(같은 조합을 장비 수천 대가 나눠도 셈 1번)', async () => {
  const D = 4000;
  const all = new Set(); const half = new Set();
  for (let i = 0; i < D; i += 1) { const id = `m${String(i).padStart(6, '0')}`; all.add(id); if (i % 2 === 0) half.add(id); }
  const byKey = new Map([['ALL', all], ['HALF', half]]);
  let pauses = 0; const pause = async () => { pauses += 1; };
  // 비동기판(관리자 전산실 조회가 쓰는 것)
  const a = R._sharedGroupsForTest(byKey);
  const r0 = R._unionRunsForTest();
  for (const id of half) assert.equal(await a.totalAsync(id, pause), D - 1);
  assert.equal(R._unionRunsForTest() - r0, 1, '비동기판: {ALL, HALF} 조합 하나에 셈 한 번(변이 MA10 — 메모를 남기지 않으면 2,000번)');
  // 동기판(시험 · 작은 원장) — 새 무리로 따로
  const b = R._sharedGroupsForTest(byKey);
  const r1 = R._unionRunsForTest();
  for (const id of half) assert.equal(b.total(id), D - 1);
  assert.equal(R._unionRunsForTest() - r1, 1, '동기판: 셈 한 번');
  // 무리 하나에만 든 장비는 합집합 셈을 하지 않는다
  for (const id of all) if (!half.has(id)) { assert.equal(b.total(id), D - 1); break; }
  assert.equal(R._unionRunsForTest() - r1, 1);
});

// ── K16-1 · K16-3(병적 원장 — SQL 로 만든 큰 겹침) ──
async function pathological(D, tag) {
  await R.openRackDb(); R._closeForTest();   // 표가 있게(이 시험만 돌려도)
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
    const s = `TWIN${tag}0000Z`; const ex = [...(i % 2 === 0 ? [`HALF${tag}000Z`] : []), `PAIR${tag}${String(i >> 1).padStart(7, '0')}Z`];   // 무리가 이 전산실 안에서만
    insPlace.run(id(), rack, 'full', 1 + (i % 40), 1, 'storage', `a${i}`, 'm', s, L.serialKeyOf(s), JSON.stringify(ex), '', null, null, null, 0);
  }
  db.exec("DELETE FROM rack_meta WHERE k IN ('placeKeys')");
  db.exec('COMMIT'); db.close();
  restart(); await R.openRackDb(); await R._resyncForTest();
  return { room, site };
}
/** 응답 안 일관성 — 상대 위치 글('데이터센터 › 전산실 › 랙 · U · 이름')이 같은 응답의 장비 · 랙 · 전산실 · 데이터센터를 가리키는가 · 앞 20곳 + 남은 수 계약 */
function mixedIn(got) {
  const labels = new Set(got.places.map((p) => p.label)); const racks = new Set(got.racks.map((r) => r.name));
  const bad = []; let listed = 0;
  for (const p of got.places) {
    for (const w of p.serialDupWith || []) {
      listed += 1;
      const [loc] = w.split(' · '); const lab = w.split(' · ').pop(); const [s, rm, rk] = loc.split(' › ');
      if (!labels.has(lab)) bad.push(`이름 ${lab}`); if (!racks.has(rk)) bad.push(`랙 ${rk}`);
      if (rm !== got.room.name) bad.push(`전산실 ${rm}`); if (s !== got.site.name) bad.push(`데이터센터 ${s}`);
    }
    if ((p.serialDupWith || []).length < 20 && p.serialDupMore > 0) bad.push(`계약 ${p.label}`);
  }
  return { bad, listed };
}
test('K16-1: 같은 흡수 차례를 함께 탄 관리자 조회와 쓰기 — 응답은 한 시점(쓰기 뒤) · 이름 · 랙 · 전산실 · 빼기 넷 다', async () => {
  for (const [i, kind] of ['place.update', 'rack.update', 'room.rename', 'place.remove'].entries()) {
    const { room } = await pathological(200, `e1${i}`);
    bumpSnap();
    const r0 = await roomOf(ADMIN, room);
    assert.equal(r0.statusCode, 200, JSON.stringify(r0.body));
    const before = r0.body;
    const freq = new Map(); for (const p of before.places) for (const w of p.serialDupWith || []) { const l = w.split(' · ').pop(); freq.set(l, (freq.get(l) || 0) + 1); }
    const [la] = [...freq].sort((a, b) => b[1] - a[1]).map(([l]) => l);
    const pA = before.places.find((p) => p.label === la);
    assert.ok(pA && freq.get(la) > 50, `전제: 상대 목록에 자주 나오는 장비 ${la} ${freq.get(la)}`);
    const body = kind === 'place.update' ? { op: kind, id: pA.id, rev: before.rev, place: { label: `${pA.label}-RENAMED` } }
      : kind === 'rack.update' ? { op: kind, id: pA.rackId, rev: before.rev, rack: { name: 'RACK-RENAMED' } }
        : kind === 'room.rename' ? { op: kind, id: room, name: 'ROOM-RENAMED' }
          : { op: kind, id: pA.id, rev: before.rev };
    // 흡수 차례 하나를 먼저 쥔다 — 그 뒤 같은 틱에 부른 조회 · 쓰기는 다음 차례(시작 전)를 함께 타 await 마다 번갈아 이어진다(운영: 주기 흡수 · 다른 요청이 차례를 쥔 동안 온 요청)
    const blocker = M.absorbFleet(null, {});
    const rP = roomOf(ADMIN, room); const wP = op(body);
    await blocker;
    const [rr, ww] = await Promise.all([rP, wP]);
    assert.equal(ww.statusCode, 200, `${kind}: ${JSON.stringify(ww.body)}`);
    assert.equal(rr.statusCode, 200, `${kind}: ${JSON.stringify(rr.body)}`);
    const got = rr.body;
    const { bad, listed } = mixedIn(got);
    assert.ok(listed > 0, '전제: 상대 위치 글이 있다');
    assert.deepEqual(bad.slice(0, 5), [], `${kind}: 응답 안의 다른 시점(15회차 판 — 위치 글 수천 곳이 응답에 없는 이름 · 랙 · 전산실)`);
    const now = (await roomOf(ADMIN, room)).body;
    assert.equal(got.rev, now.rev, `${kind}: 응답 rev 가 그 응답의 장비 목록과 같은 시점(쓰기 뒤)`);
    if (kind === 'place.remove') assert.ok(!got.places.some((p) => p.id === pA.id), '뺀 장비가 목록에 남지 않는다(겹침에서만 빠지지 않는다)');
    if (kind === 'room.rename') assert.equal(got.room.name, 'ROOM-RENAMED');
  }
});

// ── K16-2 ──
test('K16-2 · T17-1 · T18-1: 무리 여럿 꼴(장비마다 무리 17개)에서 상대 id 고르기도 장비마다 양보한다 — 그 구간 안 최대 정지 40ms 미만 · 답은 양보 없는 셈과 같다', async () => {
  // SQL 로 고친 원장(R14L-5 와 같은 도달 조건): 장비마다 주 시리얼 + 추가 시리얼 16개 — 키 하나를 약 50대가 나눈다(16회차 반증 G2 꼴)
  await R.openRackDb(); R._closeForTest();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(process.env.RACK_DB);
  const D = 3000; const nKey = Math.floor(D * 17 / 50);
  let n = 0; const id = () => `c2${(++n).toString(16).padStart(14, '0')}`;
  let seed = 7; const rr = (m) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % m; };
  const key = () => `G2K${String(rr(nKey)).padStart(6, '0')}Z`;
  db.exec('BEGIN');
  const site = id(); db.prepare('INSERT INTO rack_site (id,corp_id,name,sort,created_at) VALUES (?,?,?,?,?)').run(site, 'px', 'PS-g2', 0, 0);
  const room = id(); db.prepare('INSERT INTO rack_room (id,site_id,name,sort,rev,updated_at) VALUES (?,?,?,?,0,?)').run(room, site, 'PR', 0, 0);
  const insRack = db.prepare('INSERT INTO rack_rack (id,room_id,name,row_name,type_id,height_u,role,pdu_a,pdu_b,sort) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const insPlace = db.prepare('INSERT INTO rack_place (id,rack_id,face,u_start,u_size,kind,label,model,serial,serial_key,extra_serials,note,rated_w,op_w,weight_kg,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  let rack = null;
  for (let i = 0; i < D; i += 1) {
    if (i % 40 === 0) { rack = id(); insRack.run(rack, room, `K${i}`, 'A', '', 42, '', 2, 2, i); }
    const s = key(); const ks = new Set(); while (ks.size < 16) { const k = key(); if (k !== s) ks.add(k); }
    insPlace.run(id(), rack, 'full', 1 + (i % 40), 1, 'storage', `g${i}`, 'm', s, L.serialKeyOf(s), JSON.stringify([...ks]), '', null, null, null, 0);
  }
  db.exec("DELETE FROM rack_meta WHERE k IN ('placeKeys')");
  db.exec('COMMIT'); db.close();
  restart(); await R.openRackDb(); await R._resyncForTest();
  bumpSnap();
  await roomOf(ADMIN, room);   // 데우기
  // 17회차 T17-1(재현 — 이 시험의 헛통과): 예전 단언은 '1ms 타이머가 한 번이라도 돈다' 뿐이라 고리 끝에 한 번만 양보하거나(최대 정지가 16회차 전으로)
  //   중간에 한 번만 양보해도 통과했다. 상대 id 고르기 **구간 안**의 최대 정지(루프 한 바퀴 사이 간격)를 구간 길이와 견준다 — 장비마다 양보하면 정지는 양보 간격(15ms)
  //   수준이고, 한두 번만 양보하면 구간의 절반 이상이다. 비율 시험 틀(번갈아 · 가장 좋은 값): 세 번 재어 가장 작은 비율.
  const probe = () => {
    let on = false; let t0 = 0; let last = 0; let maxGap = 0; let ticks = 0; let w = 0;
    const tick = () => { if (!on) return; const t = performance.now(); maxGap = Math.max(maxGap, t - last); last = t; ticks += 1; setImmediate(tick); };
    return {
      hook: (ph) => { const t = performance.now(); if (ph === 'start') { on = true; t0 = t; last = t; setImmediate(tick); } else { on = false; maxGap = Math.max(maxGap, t - last); w = t - t0; } },
      get: () => ({ maxGap, w, ticks, ratio: w > 0 ? maxGap / w : 1 }),
    };
  };
  let got; const runs = [];
  for (let k = 0; k < 5; k += 1) {
    const pr = probe();
    RT._setDupIdsSpanForTest(pr.hook);
    try { got = await roomOf(ADMIN, room); } finally { RT._setDupIdsSpanForTest(null); }
    assert.equal(got.statusCode, 200, JSON.stringify(got.body));
    runs.push(pr.get());
  }
  // 18회차 T18-1(재현): 비율(최대 정지 / 구간)은 구간 길이에 따라 허용 정지가 달라 양보 간격을 3배(15 → 45 · 50ms)로 늘린 회귀를 통과시켰고, 전제 w ≥ 40 은
  //   빠른 기계에서 거짓 실패할 수 있었다 — **절대** 최대 정지로 본다(다섯 번 중 가장 작은 값 · 장비마다 15ms 양보면 약 16ms · 한두 번 양보 · 간격 3배는 45ms 이상).
  const best = runs.reduce((a, b) => (b.maxGap < a.maxGap ? b : a));
  assert.ok(best.maxGap < 40, `상대 id 고르기 구간 안 최대 정지 ${best.maxGap.toFixed(1)}ms(장비마다 15ms 양보 — 고리 끝 한 번 · 500번째 한 번 · 간격 45ms 판은 넘는다) ${JSON.stringify(runs)}`);
  // 답은 양보 없는 동기 셈과 같다
  const ix = await R.placedSerialIndex('px', { partners: true });
  let checked = 0;
  for (const p of got.body.places) {
    if (!ix.shared.has(p.id)) continue;
    const ids = ix.shared.idsOf(p.id, RT.SERIAL_DUP_SHOW); const total = ix.shared.total(p.id);
    assert.equal((p.serialDupWith || []).length, ids.length, p.label);
    assert.equal(p.serialDupMore || 0, Math.max(0, total - RT.SERIAL_DUP_SHOW), p.label);
    if ((checked += 1) >= 200) break;
  }
  assert.ok(checked > 0);
});

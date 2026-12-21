// 랙 실장도 — 2026-12-21 63회차(62회차 수정분 반증) 수정의 회귀.
//   R63L-1(L 추정 → 메인 재현 · 집계 도입부터): 가림 집계(`GET /tools/rack/mask-census`)가 법인 글을 전산실마다 읽고 양보하는 틈의 쓰기로
//          어느 시점에도 없던 수를 셌다(메모가 있는 장비 1대를 전산실 A → B 로 옮기면 '메모가 있는 장비 2 · 장비 2') · 전 법인 시리얼 색인은 집계 처음에 한 번이라
//          집계 도중 그 법인에 새로 적힌 시리얼이 든 글을 '가려지지 않는 글' 로 셌다 — 이제 법인마다 원장 표식 → 그 표의 색인 → 법인 글 → 그 법인 번호 대조(`censusCorpRead`).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr63fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, query = {}, body = {}, reqExtra = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params: {}, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, ...reqExtra };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: 'vc-b', name: 'b', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
dc.addDatacenter({ id: 'jp', name: 'JP' }); dc.setVcenterDatacenter('vc-b', 'jp');
const op = async (body) => { const r = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.body; };
const census = (extra = {}) => call('GET /tools/rack/mask-census', { user: ADMIN, ...extra });

// 원장: kr — 데이터센터 하나 · 전산실 A · B(랙 하나씩) · A 에 메모가 있는 장비 하나 + 시리얼 없이 이름에 'SVQ0099' · 모델에 'SVQ0123' 을 적은 장비 하나 / jp — 전산실 하나
const site = (await op({ op: 'site.add', corpId: 'kr', name: '서울' })).id;
const roomA = (await op({ op: 'room.add', siteId: site, name: 'A' })).id;
const roomB = (await op({ op: 'room.add', siteId: site, name: 'B' })).id;
const revs = {};
const ka = await op({ op: 'rack.add', roomId: roomA, rev: 0, rack: { name: 'RA', heightU: 42 } }); const rackA = ka.id; revs[roomA] = ka.rev;
const kb = await op({ op: 'rack.add', roomId: roomB, rev: 0, rack: { name: 'RB', heightU: 42 } }); const rackB = kb.id; revs[roomB] = kb.rev;
const NOTE_DEV = { face: 'front', uStart: 10, uSize: 2, kind: 'server', label: 'web-01', model: 'R750', note: '운영 메모' };
const pa = await op({ op: 'place.add', rackId: rackA, rev: revs[roomA], place: NOTE_DEV }); let notePlace = pa.id; revs[roomA] = pa.rev;
const pl = await op({ op: 'place.add', rackId: rackA, rev: revs[roomA], place: { face: 'front', uStart: 20, uSize: 1, kind: 'other', label: 'db SVQ0099 rear', model: 'R750 SVQ0123' } }); revs[roomA] = pl.rev;
const jsite = (await op({ op: 'site.add', corpId: 'jp', name: '도쿄' })).id;
const jroom = (await op({ op: 'room.add', siteId: jsite, name: 'J' })).id;
revs[jroom] = (await op({ op: 'rack.add', roomId: jroom, rev: 0, rack: { name: 'RJ', heightU: 42 } })).rev;

/** 장비를 전산실 A ↔ B 로 옮긴다(빼고 놓기 — 옮기기는 같은 전산실 안에서만). */
async function moveNote(toB) {
  const from = toB ? roomA : roomB; const toRack = toB ? rackB : rackA; const to = toB ? roomB : roomA;
  revs[from] = (await op({ op: 'place.remove', id: notePlace, rev: revs[from] })).rev;
  const r = await op({ op: 'place.add', rackId: toRack, rev: revs[to], place: NOTE_DEV }); notePlace = r.id; revs[to] = r.rev;
}

test('R63L-1 쓰기 없음: 법인마다 한 번만 읽는다 · 수는 원장 그대로', async () => {
  const seen = [];
  RT._setCensusRoomPauseForTest(async (corpId, i) => { seen.push(`${corpId}:${i}`); });
  try {
    const c = await census();
    assert.equal(c.statusCode, 200);
    assert.equal(c.body.notes, 1); assert.equal(c.body.places, 2); assert.equal(c.body.racks, 3);
    assert.deepEqual([...new Set(seen)].sort(), ['jp:0', 'kr:0', 'null:0']);   // 다시 읽기 없음 · 재료 흡수도 한 번(64회차 R64S-1 — 'null' = 재료 갈고리)
  } finally { RT._setCensusRoomPauseForTest(null); }
});

test('R63L-1 전산실 사이 틈에 다른 전산실로 옮겨도 섞인 수를 내지 않는다(그 법인만 다시 읽기)', async () => {
  let moved = 0; const tries = [];
  RT._setCensusRoomPauseForTest(async (corpId, i, where) => {
    tries.push(`${corpId}:${i}`);
    if (corpId === 'kr' && i === 0 && where === 'room' && moved === 0) { moved += 1; await moveNote(true); }   // 전산실 A 를 읽은 뒤 · B 를 읽기 전
  });
  try {
    const c = await census();
    assert.equal(c.statusCode, 200);
    assert.equal(moved, 1);
    // 고치기 전: notes 2 · places 3(옮긴 장비를 A 와 B 에서 두 번) — 옮기기 앞에도 뒤에도 메모 장비는 1대
    assert.equal(c.body.notes, 1); assert.equal(c.body.places, 2);
    assert.ok(tries.includes('kr:1'), 'kr 은 다시 읽었다');
    assert.ok(!tries.includes('jp:1'), '다른 법인의 쓰기가 아니면 jp 는 다시 읽지 않는다');
  } finally { RT._setCensusRoomPauseForTest(null); await moveNote(false); }
});

test('R63L-1 집계 도중 그 법인에 새로 적힌 시리얼 — 색인도 같은 시점(글만 새 원장이 아니다)', async () => {
  const before = await census();
  assert.equal(before.statusCode, 200);
  const tag0 = before.body.fields.label.tag;   // 'db SVQ0099 rear' 는 아직 어느 장비의 시리얼도 아니다
  let added = null;
  RT._setCensusRoomPauseForTest(async (corpId, i, where) => {
    if (corpId === 'kr' && i === 0 && where === 'room' && !added) {
      const r = await op({ op: 'place.add', rackId: rackB, rev: revs[roomB], place: { face: 'front', uStart: 30, uSize: 1, kind: 'server', label: 'web-y', serial: 'SVQ0099' } });
      added = r.id; revs[roomB] = r.rev;
    }
  });
  try {
    const c = await census();
    assert.equal(c.statusCode, 200);
    // 고치기 전: 글은 새 원장(web-y 까지)인데 색인은 옛 원장이라 'db SVQ0099 rear' 를 가려지지 않는 글로 셌다
    assert.equal(c.body.fields.label.tag, tag0 + 1, JSON.stringify(c.body.fields.label));
    assert.equal(c.body.places, 3);
  } finally {
    RT._setCensusRoomPauseForTest(null);
    revs[roomB] = (await op({ op: 'place.remove', id: added, rev: revs[roomB] })).rev;
  }
  // 장비를 빼도 그 시리얼은 기록(rack_serial_seen)에 남아 계속 가린다(가림 재료는 줄지 않는다 — 19회차 S19-2)
  const back = await census();
  assert.equal(back.body.fields.label.tag, tag0 + 1);
});

test('R63L-1 계속 바뀌면 섞인 수 대신 503 ledgerBusy(다시 읽기 STABLE_TRIES 번) · 잠금은 풀린다', async () => {
  const tries = []; let flip = true;
  RT._setCensusRoomPauseForTest(async (corpId, i, where) => {
    tries.push(`${corpId}:${i}`);
    if (corpId === 'kr' && where === 'room') { await moveNote(flip); flip = !flip; }
  });
  try {
    const c = await census();
    assert.equal(c.statusCode, 503);
    assert.equal(c.body.code, 'ledgerBusy');
    assert.match(c.body.reason, /세는 동안 랙 원장이나 가림 재료가 계속 바뀌어/);   // 화면이 그대로 보이는 글(집계에 맞는 말 — 전산실 조회의 '화면' 글이 아니다)
    assert.equal(new Set(tries.filter((x) => x.startsWith('kr:'))).size, RT.STABLE_TRIES);
  } finally { RT._setCensusRoomPauseForTest(null); }
  if (!flip) await moveNote(false);   // 마지막이 B 로 옮긴 것이면 A 로 되돌린다
  const again = await census();
  assert.equal(again.statusCode, 200);   // 집계 잠금(동시 1건)은 503 뒤에도 풀려 있다
  assert.equal(again.body.notes, 1); assert.equal(again.body.places, 2);
});

test('R63L-1 끊긴 요청은 다시 읽지 않는다', async () => {
  const tries = []; const reqExtra = { res: { destroyed: false } };
  RT._setCensusRoomPauseForTest(async (corpId, i, where) => {
    tries.push(`${corpId}:${i}`);
    if (corpId === 'kr' && i === 0 && where === 'room' && !reqExtra.res.destroyed) { await moveNote(true); reqExtra.res.destroyed = true; }   // 전산실 A 를 읽은 뒤 한 번 · 그 뒤 받는 쪽이 끊는다
  });
  try {
    const c = await census({ reqExtra });
    assert.equal(c.statusCode, 503);
    assert.ok(!tries.includes('kr:1'));
  } finally { RT._setCensusRoomPauseForTest(null); await moveNote(false); }
});

test('R63L-1 색인을 만든 뒤 · 글을 읽기 앞의 쓰기도 걸린다(표식은 색인 · 글을 읽기 앞)', async () => {
  const before = await census();
  const tag0 = before.body.fields.model.tag;   // 모델 칸 'R750 SVQ0123' 은 아직 어느 장비의 시리얼도 아니다
  let added = null; const tries = [];
  RT._setCensusRoomPauseForTest(async (corpId, i, where) => {
    tries.push(`${corpId}:${i}:${where}`);
    if (corpId === 'kr' && i === 0 && where === 'index' && !added) {
      const r = await op({ op: 'place.add', rackId: rackB, rev: revs[roomB], place: { face: 'front', uStart: 34, uSize: 1, kind: 'server', label: 'web-z', serial: 'SVQ0123' } });
      added = r.id; revs[roomB] = r.rev;
    }
  });
  try {
    const c = await census();
    assert.equal(c.statusCode, 200);
    assert.ok(tries.includes('kr:1:index'), 'kr 은 다시 읽었다');
    assert.equal(c.body.fields.model.tag, tag0 + 1, JSON.stringify(c.body.fields.model));
  } finally {
    RT._setCensusRoomPauseForTest(null);
    revs[roomB] = (await op({ op: 'place.remove', id: added, rev: revs[roomB] })).rev;
  }
});

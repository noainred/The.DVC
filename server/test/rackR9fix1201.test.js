// 랙 실장도 — 2026-12-01 9회차(7 · 8회차 수정분 반증 — 4축 · 결함마다 2관점 · 확정 25 · 갈림 2) 수정의 회귀.
//   R9C-1 이름 비교는 '지금 입력 정리' 와 '눈에 보이는 글' 로 · R9C-4 쌍둥이 없는 폭 차이는 바뀐다(데이터센터 · 전산실 · 랙) ·
//   R9C-2 시리얼 키가 보이지 않는 글자도 지운다(판 번호 3) · R9C-3 옛 원장의 같은 시리얼 장비는 '중복'(잇지 않는다) ·
//   R9C-5 · P9-2 법인 목록은 시리얼 기록 표를 훑지 않는다 · P9-1 · S9-1 범위 관리자 시리얼 칸 검사는 색인 없이 같은 판정 ·
//   S9-5 · S9-6 · T1 보내는 쪽 집계(중복 제거 · 그곳만 · 정확한 값과 순서) · S9-2 · F7 수집 시각은 엄격한 꼴만 · 수로.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr9fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const { VALUE_SLICE } = await import(`${S}/util/timeSlice.js`);   // 56회차 R56L-1: 모으기는 16대마다 양보(전에는 1,024)
const P = await import(`${S}/rack/project.js`);
const T = await import(`${S}/rack/textMask.js`);
after(() => R._closeForTest());
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const ADMIN_A = U('admin-a', 'admin', ['vc-a']);
const OP_A = U('op-a', 'operator', ['vc-a']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: 'vc-b', name: 'b', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
dc.addDatacenter({ id: 'us', name: 'US' }); dc.setVcenterDatacenter('vc-b', 'us');
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const W = {};
const roomOf = async (user, id = W.room) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;
const placeOf = async (user, pid, room = W.room) => (await roomOf(user, room)).places.find((p) => p.id === pid);
const db = async () => R.openRackDb();
const versions = async (corp = 'kr') => (await db()).prepare('SELECT COUNT(*) AS n FROM rack_version WHERE corp_id = ?').get(corp).n;
const logs = async () => (await db()).prepare('SELECT COUNT(*) AS n FROM rack_log').get().n;
async function place(label, u, extra = {}) {
  const r = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label, ...extra } });
  W.rev = r.rev; return r.id;
}

test('준비 — 법인 둘(kr · us) · 데이터센터 · 전산실 · 랙', async () => {
  registry.importServers([
    { id: 'kr1', name: 'kr1', host: 'https://kr-own-bmc.mgmt.example', username: 'root', password: 'x', serviceTag: 'KRSRV001', vcenterId: 'vc-a' },
    { id: 'us1', name: 'us1', host: 'https://us-secret-bmc.mgmt.example', username: 'root', password: 'x', serviceTag: 'USSRV001', vcenterId: 'vc-b' },
  ]);
  W.site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: W.site, name: 'R' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A1', heightU: 42 } });
  W.rack = k.id; W.rev = k.rev;
});

// ── R9C-1 ──
test('R9C-1: 보이지 않는 글자가 든 옛 이름 — 그대로 저장은 unchanged · 눈으로 같은 새 이름은 409 · 랙의 다른 칸 고치기는 막히지 않는다', async () => {
  const d = await db();
  // 전산실: 'IV' 와 옛 'IV<U+200B>'(3.33~3.41 판은 C0 만 지웠다)
  const a = await okOp({ op: 'room.add', siteId: W.site, name: 'IV' });
  const b = await okOp({ op: 'room.add', siteId: W.site, name: 'IV-OLD' });
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('IV\u200b', b.id);
  const v0 = await versions(); const l0 = await logs();
  let r = await okOp({ op: 'room.rename', id: b.id, name: 'IV\u200b' });   // 화면은 지금 이름을 그대로 보낸다
  assert.equal(r.unchanged, true, JSON.stringify(r));
  r = await okOp({ op: 'room.rename', id: a.id, name: 'IV' });
  assert.equal(r.unchanged, true);
  assert.equal(d.prepare('SELECT name FROM rack_room WHERE id = ?').get(b.id).name, 'IV\u200b', '옛 이름은 그대로');
  assert.equal(await versions(), v0, '판 +0'); assert.equal(await logs(), l0, '이력 +0');
  // 눈으로 같은 새 이름: 옛 'I<U+200B>W' 옆에 'IW' · 옛 'ＩＷ<U+FEFF>' 옆에 'IW'
  const c = await okOp({ op: 'room.add', siteId: W.site, name: 'IW-OLD' });
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('I\u200bW', c.id);
  assert.equal((await op({ op: 'room.add', siteId: W.site, name: 'IW' })).statusCode, 409, '보이지 않는 글자만 다른 이름');
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('ＩＷ\ufeff', c.id);
  assert.equal((await op({ op: 'room.add', siteId: W.site, name: 'IW' })).statusCode, 409, '전각 + 보이지 않는 글자');
  // 48회차 R48S-1: 정리는 보이지 않는 글자를 **지운다**(가림 판정과 같은 눈) — 옛 'I<U+200B>W' 를 정리하면 'IW'(예전엔 'I W' 로 바꿔 '정리하면 같아질 이름' 으로 409 였다).
  //   'I W' 는 눈에도 다른 이름이라 새로 만들 수 있고, 쌍둥이('IW')가 없는 옛 'I<U+200B>W' 를 그대로 저장하면 정리한 이름 'IW' 로 바뀐다(R9C-4 와 같은 규칙 — 이력 +1).
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('I\u200bW', c.id);
  const sp = await okOp({ op: 'room.add', siteId: W.site, name: 'I W' });
  const l1 = await logs();
  const rw = await okOp({ op: 'room.rename', id: c.id, name: 'I\u200bW' });
  assert.ok(!rw.unchanged, JSON.stringify(rw));
  assert.equal(d.prepare('SELECT name FROM rack_room WHERE id = ?').get(c.id).name, 'IW', '정리한 이름 — 공백 없이');
  assert.equal(await logs(), l1 + 1, '이력 +1');
  assert.equal((await op({ op: 'room.add', siteId: W.site, name: 'IW' })).statusCode, 409, '이제 같은 이름');
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('IW-OLD', c.id);
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('I W-NEW', sp.id);
  // 눈에 같은 다른 이름으로 바꾸기: 'IX' 가 있는데 옛 'I<U+200B>X' 를 'IX' 로 — 같은 이름 둘을 만들지 않고 그대로 둔다(정리 차이뿐)
  await okOp({ op: 'room.add', siteId: W.site, name: 'IX' });
  const x = await okOp({ op: 'room.add', siteId: W.site, name: 'IX-OLD' });
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('I\u200bX', x.id);
  assert.equal((await okOp({ op: 'room.rename', id: x.id, name: 'IX' })).unchanged, true, '눈에 같은 이름 — 그대로');
  assert.equal(d.prepare('SELECT name FROM rack_room WHERE id = ?').get(x.id).name, 'I\u200bX');
  // 데이터센터: 'DC' 와 옛 'DC<U+00AD>'(소프트 하이픈)
  const s1 = await okOp({ op: 'site.add', corpId: 'kr', name: 'DC' });
  const s2 = await okOp({ op: 'site.add', corpId: 'kr', name: 'DC-OLD' });
  d.prepare('UPDATE rack_site SET name = ? WHERE id = ?').run('DC\u00ad', s2.id);
  assert.equal((await okOp({ op: 'site.rename', id: s2.id, name: 'DC\u00ad' })).unchanged, true);
  assert.equal((await okOp({ op: 'site.rename', id: s1.id, name: 'DC' })).unchanged, true);
  assert.equal((await op({ op: 'site.rename', id: W.site, name: 'DC' })).statusCode, 409, '다른 데이터센터를 그 이름으로 — 409');
  // 랙: 'C1' 과 옛 'C1<U+200B>' — 이름 그대로 + 용도
  const k1 = await okOp({ op: 'rack.add', roomId: W.room, rev: W.rev, rack: { name: 'C1', heightU: 42 } }); W.rev = k1.rev;
  const k2 = await okOp({ op: 'rack.add', roomId: W.room, rev: W.rev, rack: { name: 'C1-OLD', heightU: 42 } }); W.rev = k2.rev;
  d.prepare('UPDATE rack_rack SET name = ? WHERE id = ?').run('C1\u200b', k2.id);
  await R._resyncForTest(); W.rev = (await roomOf(ADMIN)).rev;
  r = await okOp({ op: 'rack.update', id: k2.id, rev: W.rev, rack: { name: 'C1\u200b', role: 'db' } }); W.rev = r.rev;
  assert.deepEqual({ ...d.prepare('SELECT name, role FROM rack_rack WHERE id = ?').get(k2.id) }, { name: 'C1\u200b', role: 'db' }, '이름은 그대로 · 용도는 고쳐졌다');
  // 랙 종류(전 법인 공용): 옛 '42U<U+00AD>' 옆에 '42U'
  const t = await okOp({ op: 'type.add', name: '42U-OLD', heightU: 42 });
  d.prepare('UPDATE rack_type SET name = ? WHERE id = ?').run('42U\u00ad', t.id);
  assert.equal((await op({ op: 'type.add', name: '42U', heightU: 42 })).statusCode, 409);
  await okOp({ op: 'type.remove', id: t.id });
});

// ── R9C-4 ──
test('R9C-4: 쌍둥이가 없으면 폭만 다른 이름은 정리한 이름으로 바뀐다(데이터센터 · 전산실 · 랙 — 판 · 이력 +1) · 데이터센터 쌍둥이 · 셋 쌍둥이는 그대로', async () => {
  const d = await db();
  // 쌍둥이 없음 — 바뀐다
  const s = await okOp({ op: 'site.add', corpId: 'kr', name: 'WIDE-SITE' });
  d.prepare('UPDATE rack_site SET name = ? WHERE id = ?').run('ＥＸ', s.id);
  let v0 = await versions();
  let r = await okOp({ op: 'site.rename', id: s.id, name: 'ＥＸ' });
  assert.notEqual(r.unchanged, true, JSON.stringify(r));
  assert.equal(d.prepare('SELECT name FROM rack_site WHERE id = ?').get(s.id).name, 'EX', '데이터센터 — 반각으로');
  assert.equal(await versions(), v0 + 1);
  const m = await okOp({ op: 'room.add', siteId: W.site, name: 'WIDE-ROOM' });
  d.prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('Ｅ', m.id);
  v0 = await versions(); const l0 = await logs();
  r = await okOp({ op: 'room.rename', id: m.id, name: 'Ｅ' });
  assert.notEqual(r.unchanged, true);
  assert.equal(d.prepare('SELECT name FROM rack_room WHERE id = ?').get(m.id).name, 'E', '전산실 — 반각으로');
  assert.equal(await versions(), v0 + 1); assert.equal(await logs(), l0 + 1);
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: W.rev, rack: { name: 'WIDE-RACK', heightU: 42 } }); W.rev = k.rev;
  d.prepare('UPDATE rack_rack SET name = ? WHERE id = ?').run('Ｂ９', k.id);
  await R._resyncForTest(); W.rev = (await roomOf(ADMIN)).rev;
  v0 = await versions();
  r = await okOp({ op: 'rack.update', id: k.id, rev: W.rev, rack: { name: 'Ｂ９' } }); W.rev = r.rev;
  assert.equal(d.prepare('SELECT name FROM rack_rack WHERE id = ?').get(k.id).name, 'B9', '랙 — 반각으로');
  assert.equal(await versions(), v0 + 1);
  // 데이터센터 쌍둥이(전각 · 반각 · 섞임 셋) — 그대로 저장은 unchanged
  const t1 = await okOp({ op: 'site.add', corpId: 'kr', name: 'DT' });
  const t2 = await okOp({ op: 'site.add', corpId: 'kr', name: 'DT-2' });
  const t3 = await okOp({ op: 'site.add', corpId: 'kr', name: 'DT-3' });
  d.prepare('UPDATE rack_site SET name = ? WHERE id = ?').run('ＤＴ', t2.id);
  d.prepare('UPDATE rack_site SET name = ? WHERE id = ?').run('DＴ', t3.id);
  v0 = await versions();
  for (const [id, name] of [[t1.id, 'DT'], [t2.id, 'ＤＴ'], [t3.id, 'DＴ']]) assert.equal((await okOp({ op: 'site.rename', id, name })).unchanged, true, name);
  assert.equal((await okOp({ op: 'site.rename', id: t3.id, name: 'ＤＴ' })).unchanged, true, '쌍둥이 철자로 바꾸기도 그대로');
  assert.equal(await versions(), v0, '판 +0');
  assert.equal((await op({ op: 'site.rename', id: t1.id, name: 'EX' })).statusCode, 409, '다른 데이터센터 이름은 409');
});

// ── R9C-2 ──
test('R9C-2: 보이지 않는 글자가 든 옛 시리얼도 등록 서버와 잇는다 · 미배치로 세지 않는다 · 같은 시리얼을 또 놓지 못한다(판 번호 3 — 열 때 다시 만든다)', async () => {
  assert.ok(R.RACK_META_VERSIONS.placeKeys >= 3 && R.RACK_META_VERSIONS.seenKeys >= 3);   // 51회차에 4로(글자 허용 목록 눈)
  registry.importServers([{ id: 'lk8', name: 'lk8', host: 'https://bmc-lk8.mgmt.example', username: 'root', password: 'x', serviceTag: 'LINK0008', vcenterId: 'vc-a' }], 'merge');
  const pid = await place('zw', 30, { kind: 'server', serial: 'TMPZW001' });
  const d = await db();
  d.prepare('UPDATE rack_place SET serial = ?, serial_key = ? WHERE id = ?').run('LINK\u200b0008', 'link\u200b0008', pid);   // 3.33~3.41 판이 저장한 값 · 옛 키
  d.prepare("UPDATE rack_meta SET v = 2 WHERE k = 'placeKeys'").run();
  d.prepare("UPDATE rack_meta SET v = 2 WHERE k = 'seenKeys'").run();
  restart();
  const d2 = await db();
  assert.equal(d2.prepare("SELECT v FROM rack_meta WHERE k = 'placeKeys'").get().v, R.RACK_META_VERSIONS.placeKeys, '열 때 키 칸 · 색인을 다시 만들었다');
  assert.equal(d2.prepare("SELECT v FROM rack_meta WHERE k = 'seenKeys'").get().v, R.RACK_META_VERSIONS.seenKeys);
  assert.equal(d2.prepare('SELECT serial_key FROM rack_place WHERE id = ?').get(pid).serial_key, 'link0008');
  assert.ok(d2.prepare("SELECT 1 FROM rack_serial_seen WHERE corp_id = 'kr' AND key = 'link0008'").get(), '시리얼 기록에 새 키');
  const room = await roomOf(ADMIN);
  assert.equal(room.places.find((x) => x.id === pid).linkState, 'linked');
  assert.ok(!(room.unplaced || []).some((x) => /LINK0008/i.test(JSON.stringify(x))) && room.unplacedTotal === room.unplaced.length, '미배치로 세지 않는다');
  W.rev = room.rev;
  const r = await op({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 31, uSize: 1, kind: 'server', label: 'again', serial: 'LINK0008' } });
  assert.equal(r.statusCode, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'serialDup');
  assert.ok(R.RACK_META_VERSIONS.placeKeys >= 3);
  W.p8 = pid;
});

// ── R9C-3 ──
test('R9C-3 · R10L-1: 옛 원장의 같은 시리얼 — 서버 둘의 주 시리얼이면 둘 다 "중복"(잇지 않는다) · 상대가 추가 시리얼 · 서버 아닌 장비뿐이면 잇되 양쪽 모두에 상대 위치(관리자만)', async () => {
  registry.importServers([{ id: 'fw1', name: 'fw1', host: 'https://bmc-fw1.mgmt.example', username: 'root', password: 'x', serviceTag: 'FW000123', vcenterId: 'vc-a' }], 'merge');
  const half = await place('half', 33, { kind: 'server', serial: 'FW000123' });
  const wide = await place('wide', 34, { kind: 'server', serial: 'TMPWIDE1' });
  const solo = await place('solo', 35, { kind: 'server', serial: 'KRSRV001' });
  const d = await db();
  d.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('ＦＷ０００１２３', wide);   // 키 함수가 폭을 접기 전 판이 저장한 쌍둥이
  await R._resyncForTest();
  let ix = await R.placedSerialIndex('kr');
  assert.ok(ix.serverDups.has('fw000123') && !ix.serverDups.has('krsrv001'), JSON.stringify([...ix.serverDups]));
  assert.deepEqual(ix.shared.partners(half).ids, [wide]);
  for (const user of [ADMIN, OP_A]) {
    const room = await roomOf(user);
    for (const id of [half, wide]) {
      const p = room.places.find((x) => x.id === id);
      assert.equal(p.linkState, 'dup', `${user.username} ${id}`); assert.equal(p.link, null, '잇지 않는다(둘 다 같은 등록 서버 — 어느 쪽이 맞는지 알 수 없다)');
      if (user === ADMIN) assert.deepEqual(p.serialDupWith, [`S › R › A1 · ${id === half ? 'U34 · wide' : 'U33 · half'}`], '관리자에게 상대 위치(11회차 W11-2: U 위치 포함)');
      else assert.equal(p.serialDupWith, undefined, '조회 계정에는 싣지 않는다');
    }
    assert.equal(room.places.find((x) => x.id === solo).linkState, 'linked', '다른 장비는 그대로');
  }
  // 상대가 다른 장비의 **추가 시리얼**(서버 아닌 장비)뿐이면 — 서버는 잇는다(예전처럼) · 겹침은 양쪽 모두에(10회차 R10L-1: 한쪽에만 붙어 상대를 찾을 수 없었고 연결도 끊겼다)
  W.rev = (await roomOf(ADMIN)).rev;
  const ext = await place('ext', 36, { kind: 'storage', serial: 'EXT00001', extraSerials: ['EXTTMP01'] });   // 새 쓰기는 중복을 막으므로 옛 값은 SQL 로
  d.prepare('UPDATE rack_place SET extra_serials = ? WHERE id = ?').run(JSON.stringify(['ＫＲＳＲＶ００１']), ext);
  await R._resyncForTest();
  ix = await R.placedSerialIndex('kr');
  assert.ok(!ix.serverDups.has('krsrv001'), '서버의 주 시리얼은 하나뿐');
  const sp = await placeOf(ADMIN, solo); const ep = await placeOf(ADMIN, ext);
  assert.equal(sp.linkState, 'linked', '혼자 이어지던 서버의 연결은 끊지 않는다');
  assert.deepEqual(sp.serialDupWith, ['S › R › A1 · U36 · ext']); assert.deepEqual(ep.serialDupWith, ['S › R › A1 · U35 · solo'], '상대(서버 아닌 장비)에도 표시');
  assert.equal((await placeOf(OP_A, ext)).serialDupWith, undefined);
  // 하나를 빼면 겹침이 사라진다
  W.rev = (await roomOf(ADMIN)).rev;
  W.rev = (await okOp({ op: 'place.remove', id: wide, rev: W.rev })).rev;
  W.rev = (await okOp({ op: 'place.remove', id: ext, rev: W.rev })).rev;
  const hp = await placeOf(ADMIN, half);
  assert.equal(hp.linkState, 'linked'); assert.equal(hp.serialDupWith, undefined);
  assert.equal((await placeOf(ADMIN, solo)).serialDupWith, undefined);
  W.rev = (await okOp({ op: 'place.remove', id: half, rev: W.rev })).rev;
  W.rev = (await okOp({ op: 'place.remove', id: solo, rev: W.rev })).rev;
});

// ── R9C-5 · P9-2 ──
test('R9C-5 · P9-2: 법인 목록은 시리얼 기록 표를 훑지 않는다(법인 수만큼 건너뛰기) · 결과는 두 표의 합집합과 같다', async () => {
  const d = await db();
  const plan = d.prepare(`EXPLAIN QUERY PLAN ${R.LEDGER_CORPS_SQL}`).all().map((x) => x.detail).join(' | ');
  assert.ok(!/SCAN rack_serial_seen/.test(plan), plan);
  assert.ok(/SEARCH rack_serial_seen USING PRIMARY KEY \(corp_id>\?\)/.test(plan), plan);
  // 무작위 대조(메모리 원장 — 같은 표 정의)
  const m = new DatabaseSync(':memory:');
  m.exec('CREATE TABLE rack_site (id TEXT PRIMARY KEY, corp_id TEXT NOT NULL); CREATE INDEX ix_rack_site_corp ON rack_site(corp_id); CREATE TABLE rack_serial_seen (corp_id TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (corp_id, key)) WITHOUT ROWID;');
  let seed = 9;
  const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const corp = () => ['', 'kr', 'us', 'ＫＲ', 'a', 'zz', 'kr2', '0'][rnd(8)];
  for (let round = 0; round < 60; round += 1) {
    m.exec('DELETE FROM rack_site; DELETE FROM rack_serial_seen;');
    for (let i = rnd(6); i > 0; i -= 1) m.prepare('INSERT INTO rack_site VALUES (?, ?)').run(`s${round}-${i}`, corp());
    for (let i = rnd(40); i > 0; i -= 1) m.prepare('INSERT OR IGNORE INTO rack_serial_seen VALUES (?, ?)').run(corp(), `k${rnd(20)}`);
    const want = m.prepare('SELECT corp_id AS c FROM rack_site UNION SELECT corp_id AS c FROM rack_serial_seen ORDER BY c').all().map((x) => x.c);
    assert.deepEqual(m.prepare(R.LEDGER_CORPS_SQL).all().map((x) => x.c), want, `round ${round}`);
  }
  assert.ok((await R.ledgerCorpIds()).includes('kr'));
  // 배선 — 결과로는 UNION 과 구별되지 않으므로 함수가 이 쿼리를 쓰는지 본다(변이 S12: UNION 으로 되돌려도 시험이 모두 통과했다)
  const src = fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function ledgerCorpIds('), src.indexOf('export async function openRackDb('));
  assert.ok(fn.includes('db.prepare(LEDGER_CORPS_SQL).all()') && !/UNION/.test(fn), fn);
});

// ── P9-1 · S9-1 ──
test('P9-1 · S9-1: 범위 관리자 시리얼 칸 검사(집합 판)는 세대 색인 판정과 같다 — 무작위 대조 · 글보다 긴 주소는 담지 않는다', async () => {
  const mk = (hosts) => hosts.map((h, i) => (h === null ? { id: `10.9.${i}.1` } : { id: `s${i}`, host: h }));
  const hasHostIx = (texts, servers) => {
    const ix = M.hostIndexOf(M.fleetMaterial(servers).hosts);
    const tm = RT._textMaskOfForTest({ admin: false, showSerial: true, ix });
    return texts.some((x) => tm.hasHost(x));
  };
  let seed = 3;
  const rnd = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const alpha = 'abc.-_:19 AB가İ\u200bＫ';
  const word = (n) => { let s = ''; for (let i = 0; i < n; i += 1) s += alpha[rnd(alpha.length)]; return s; };
  let hits = 0;
  for (let round = 0; round < 3000; round += 1) {
    const hosts = Array.from({ length: 1 + rnd(5) }, () => (rnd(9) === 0 ? null : `${['', 'https://', 'HTTPS://'][rnd(3)]}${word(1 + rnd(10))}${['', ':8443', '/ui'][rnd(3)]}`));
    const servers = mk(hosts);
    const pick = servers[rnd(servers.length)];
    const core = String(pick.host || pick.id).replace(/^https?:\/\//i, '').replace(/[:/].*$/, '');
    const texts = [word(rnd(6)) + (rnd(3) ? (rnd(2) ? core.toUpperCase() : core) : '') + word(rnd(6))];
    if (rnd(3) === 0) texts.push(word(1 + rnd(8)));
    const want = hasHostIx(texts, servers);
    if (want) hits += 1;
    assert.equal(await M.scopedSerialHostHit(texts, servers), want, `${JSON.stringify(texts)} ← ${JSON.stringify(hosts)}`);
  }
  assert.ok(hits > 300, `일치하는 경우도 충분히(${hits})`);
  // 엣지 홍수(256자 주소) — 시리얼 글보다 긴 변형은 집합에 넣지 않는다
  const flood = Array.from({ length: 3000 }, (_, i) => ({ id: `f${i}`, host: `flood-${i}-${'x'.repeat(240)}.edge.example` }));
  const st = {};
  assert.equal(await M.scopedSerialHostHit(['SN12345678'], flood, null, st), false);
  assert.deepEqual(st, { looked: 0, maxLen: 10, subs: (10 - 2) * (10 - 1) / 2 }, '글보다 긴 주소는 소문자로 만들지도 않는다 · 표는 글의 부분 문자열(길이 3 이상)뿐');
  const st2 = {};
  assert.equal(await M.scopedSerialHostHit([`x flood-7-${'x'.repeat(40)}`], [...flood, { id: 'short', host: `flood-7-${'x'.repeat(40)}` }], null, st2), true);
  assert.equal(st2.looked, 1, '짧은 주소 하나만 찾아봤다 — 256자 주소 3,000개는 건너뛴다');
  // 10회차 P10-1: 짧은 주소 홍수(6만 개 · 60자) + 64자 시리얼 — 쓰기 하나의 메모리는 범위 크기가 아니라 글 길이에 비례(표 크기는 범위와 무관)
  const shortFlood = Array.from({ length: 60_000 }, (_, i) => ({ id: `sf${i}`, host: `sf-${String(i).padStart(6, '0')}-${'q'.repeat(48)}.e` }));
  const st3 = {}; const st4 = {};
  assert.equal(await M.scopedSerialHostHit(['Z'.repeat(64)], shortFlood, null, st3), false);
  assert.equal(await M.scopedSerialHostHit(['Z'.repeat(64)], shortFlood.slice(0, 10), null, st4), false);
  assert.equal(st3.subs, st4.subs, '표 크기는 범위 서버 수와 무관');
  assert.equal(st3.looked, 60_000);
});

test('P9-1 · S9-1 라우트: 범위 관리자 — 자기 범위 등록 주소는 400 · 다른 법인 주소는 200(7회차 S7-1 그대로) · 양보하며 판정', async () => {
  const room = await roomOf(ADMIN); W.rev = room.rev;
  const pid = await place('probe', 40);
  const upd = (serial, rev) => op({ op: 'place.update', id: pid, rev, place: { serial } }, ADMIN_A);
  let r = await upd('kr-own-bmc.mgmt.example', W.rev);
  assert.equal(r.statusCode, 400, JSON.stringify(r.body));
  r = await upd('x kr-own-bmc.mgmt.example', W.rev);
  assert.equal(r.statusCode, 400, '글 속에 든 등록 주소');
  r = await upd('us-secret-bmc.mgmt.example', W.rev);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body)); W.rev = r.body.rev;
  r = await op({ op: 'place.update', id: pid, rev: W.rev, place: { serial: 'us-secret-bmc.mgmt.example' } }, ADMIN);
  assert.equal(r.statusCode, 400, '전체 범위 관리자는 함대 색인으로 거절');
  W.rev = (await okOp({ op: 'place.remove', id: pid, rev: W.rev })).rev;
});

// ── S9-3 · P9-3 ──
test('S9-3 · P9-3: 흡수는 등록부 읽기 · 모으기(`VALUE_SLICE` 마다 — 56회차 전 1,024대) · 기록 대조 사이에서 양보한다 — 결과는 동기 판과 같다', async () => {
  const all = Array.from({ length: 3000 }, (_, i) => ({ id: `y${i}`, host: `yield-${i}.mgmt.example`, serviceTag: `YLD${String(i).padStart(5, '0')}` }));
  const a = M.fleetMaterial(all, { invTags: true });
  let n = 0;
  const b = await M.fleetMaterialAsync(all, { invTags: true }, async () => { n += 1; });
  assert.deepEqual(b, a);
  assert.equal(n, Math.floor(all.length / (VALUE_SLICE + 1)), '모으기 조각');
  let k = 0;
  await M.absorbFleet(all, { pause: async () => { k += 1; } });
  assert.equal(k, Math.floor(all.length / (VALUE_SLICE + 1)) + 1, '모으기 조각 · 대조 앞(읽기 바로 뒤는 루프 한 바퀴 — 아래 시험)');
  // 11회차 구조 재설계: 운영 흡수는 재료 차례 안에서 등록부를 읽는다(null) — 양보기는 그 차례가 읽기 전에 만든다
  const src = fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8');
  const v = src.slice(src.indexOf('async function viewerOf('), src.indexOf('function linkView('));
  assert.ok(v.includes('await absorbFleet(null, { out })') && v.includes("await absorbFleet(null, { forceInv: !showSerial, out, index: showSerial ? 'h' : 'ht' })"));
  const mat = fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8');
  const run = mat.slice(mat.indexOf('async function runAbsorb('), mat.indexOf('export function currentMaterialSets('));
  // 12회차 X12-1: 등록부 읽기는 재료 목록과 함께(`fleetAndMaterialServers()` — 합치기로 빠진 원격 서버까지)
  assert.ok(run.indexOf('createYielder(15)') > 0 && run.indexOf('createYielder(15)') < run.indexOf('fleetAndMaterialServers()'), '양보기는 등록부 읽기 전에 만든다(읽기가 길면 곧바로 양보)');
  assert.ok(run.indexOf('fleetAndMaterialServers()') < run.indexOf('await nextLoopTurn()'), '읽기 바로 뒤 루프 한 바퀴');
});

// ── S9-5 · S9-6 · T1 · T4 ──
test('S9-5 · S9-6 · T1: 보내는 쪽 집계 — 서로 다른 값 수 · 그곳만 보내는 수 · 순서 · 이름표 · 주소 경로 · 인벤토리 태그 · 긴 태그 · 기록에 든 값 제외 · 값은 싣지 않는다', async () => {
  const long = (i) => `long-${i}-${'y'.repeat(260)}.edge.example`;   // 255자 넘는 주소(메모리 몫 — 파일에 없다)
  const all = [
    // 중앙: 기록에 든 값(recorded) 하나 · 기록에 없는 값 하나
    { id: 'c1', host: 'recorded.mgmt.example', serviceTag: 'RECORDED1' },
    { id: 'c2', host: 'central-new.mgmt.example' },
    // fa · fb 는 같은 목록(엣지 이전 · 복제) — 같은 쪽이 같은 값을 두 번 보내도 하나
    ...[0, 1, 2].map((i) => ({ id: `a${i}`, host: long(i), remote: true, collectorId: 'fa' })),
    { id: 'a0-dup', host: long(0), remote: true, collectorId: 'fa' },
    ...[0, 1, 2].map((i) => ({ id: `b${i}`, host: long(i), remote: true, collectorId: 'fb' })),
    // fc 는 그곳만: 주소 2 + 인벤토리 태그 1 + 키 64자 넘는 태그(재료 아님)
    { id: 'c-1', host: 'only-c1.edge.example', remote: true, collectorId: 'fc', serviceTag: 'Q'.repeat(65), inv: { system: { serviceTag: 'INVONLY01' } } },
    { id: 'c-2', host: 'only-c2.edge.example', remote: true, collectorId: 'fc' },
    { id: 'c-3', host: 'only-c2.edge.example', remote: true, collectorId: 'fc' },   // 그곳만 보내는 값을 그곳이 두 번 — 여전히 그곳만(변이 S21)
  ];
  const st = { hosts: new Set(['recorded.mgmt.example']), tags: new Set(['RECORDED1']) };
  const src = await M.materialSources(all, st, null);
  assert.deepEqual(src, [   // 순서는 보내는 값(실제 기여) → 그곳만 → 이름(10회차 R10U-1)
    { source: 'collector:fc', values: 3, only: 3, valuesBy: { h: 2, t: 1 }, onlyBy: { h: 2, t: 1 } },   // 종류별 수(11회차 W11-1)
    { source: 'collector:fa', values: 3, only: 0, valuesBy: { h: 3, t: 0 }, onlyBy: { h: 0, t: 0 } },
    { source: 'collector:fb', values: 3, only: 0, valuesBy: { h: 3, t: 0 }, onlyBy: { h: 0, t: 0 } },
    { source: 'central', values: 1, only: 1, valuesBy: { h: 1, t: 0 }, onlyBy: { h: 1, t: 0 } },
  ]);
  assert.ok(!JSON.stringify(src).includes('example') && !JSON.stringify(src).includes('INVONLY'), '값은 싣지 않는다');
  // 모두 기록에 든 쪽은 없다 · 이름표는 collectorId 없으면 '?'
  const src2 = await M.materialSources([{ id: 'g', host: 'recorded.mgmt.example', remote: true, collectorId: 'good' }, { id: 'z', host: 'n.example', remote: true }], st, null);
  assert.deepEqual(src2, [{ source: 'collector:?', values: 1, only: 1, valuesBy: { h: 1, t: 0 }, onlyBy: { h: 1, t: 0 } }]);
});

test('T4: 그 종류의 지금 값 전부가 아닌 흡수(complete.t=false)는 집계의 태그 부족 수를 덮지 않는다', async () => {
  const d = await db();
  d.exec('BEGIN');
  const ins = d.prepare("INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES ('t', ?, 0)");
  for (let i = 0; i < 200_000; i += 1) ins.run(`FILLT4${String(i).padStart(7, '0')}`);
  d.exec('COMMIT');
  restart();
  const tags = Array.from({ length: 50_005 }, (_, i) => `T4OVER${String(i).padStart(6, '0')}`);
  await R.maskAbsorb([], tags, { out: {} });
  assert.equal((await R.maskSeenCounts()).short.t, 5);
  await R.maskAbsorb([], [], { out: {}, complete: { h: true, t: false } });
  assert.equal((await R.maskSeenCounts()).short.t, 5, '부분 흡수는 태그 부족 수를 0 으로 덮지 않는다');
  await R.maskAbsorb([], [], { out: {}, complete: { h: true, t: true } });
  assert.equal((await R.maskSeenCounts()).short.t, 0, '지금 값 전부를 본 흡수는 고친다');
  (await db()).exec("DELETE FROM rack_mask_seen WHERE key LIKE 'FILLT4%'");
  restart();
});

// ── S9-2 · F7 · F8 ──
test('S9-2 · F7 · F8: 엣지 수집 시각은 엄격한 꼴(수 · ISO-8601 · RFC 1123)만 · 수(epoch ms)로 보관 · 연결 정보 투영은 글자를 싣지 않는다(K4)', () => {
  const s = (v) => RI.sanitizeRemoteInv({ collectedAt: v }).collectedAt;
  assert.equal(s(1764000000000), 1764000000000);
  assert.equal(s('1764000000000'), 1764000000000, '숫자 글자는 수로');
  assert.equal(s('2025-11-24T15:00:00Z'), Date.parse('2025-11-24T15:00:00Z'));
  assert.equal(s('Mon, 24 Nov 2025 15:00:00 GMT'), Date.parse('Mon, 24 Nov 2025 15:00:00 GMT'));
  for (const v of ['unreg-secret.corp.example 2025', 'Jan 2025 (admin pw hunter2, bmc 10.77.66.55)', '(leak 10.77.66.55 x) 2025', 'secret 2025-01-01',
    'Mon Nov 24 2025 15:00:00 GMT+0000 (secret-bmc.corp.example 10.77.66.55)', 'leak 2025', `2025-11-24T15:00:00Z${' '.repeat(80)}`]) assert.equal(s(v), null, v);
  // 입구를 거치지 않은 값이 와도 연결 정보는 수만(9회차 S9-2: 이 줄을 지운 변이 K4 가 시험을 모두 통과했다)
  const v = { admin: false, text: (x) => x };
  assert.equal(P.projectLink({ serverToken: 't', collectedAt: 'Jan 2025 (admin pw hunter2, bmc 10.77.66.55)' }, v).collectedAt, null);
  assert.equal(P.projectLink({ serverToken: 't', collectedAt: '2025-11-24T15:00:00Z' }, v).collectedAt, null, '글자는 싣지 않는다(입구가 수로 바꾼다)');
  assert.equal(P.projectLink({ serverToken: 't', collectedAt: 1764000000000 }, v).collectedAt, 1764000000000);
});

test('F8 라우트: ISO 로 올라온 엣지 수집 시각도 랙 연결 정보에 시각으로 나온다', async () => {
  RI.setCollectorServers('edgeIso', 'kr', [{ id: 'ei1', name: 'ei1', host: 'https://idrac-ei1.edge.example', serviceTag: 'EISRV001', vcenterId: 'vc-a',
    inv: { system: { serviceTag: 'EISRV001', model: 'R650', powerState: 'On' }, collectedAt: '2025-11-24T15:00:00Z' } }]);
  try {
    W.rev = (await roomOf(ADMIN)).rev;
    const pid = await place('iso', 41, { kind: 'server', serial: 'EISRV001' });
    for (const user of [ADMIN, OP_A]) assert.equal((await placeOf(user, pid)).link.collectedAt, Date.parse('2025-11-24T15:00:00Z'), user.username);
    W.rev = (await okOp({ op: 'place.remove', id: pid, rev: W.rev })).rev;
  } finally { RI.clearCollectorServers('edgeIso'); }
});

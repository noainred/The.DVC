// 랙 실장도 — 2026-12-02 17회차(16회차 확정분 수정의 반증 — 2축 · 결함마다 2관점 · 8건 확정) 수정의 회귀.
//   M17-1: 구분자 숫자 관리 이름('10-20-30-40' · '192_168_1_10')은 주소다 — 16회차 판은 영숫자만 남겨 '숫자뿐' 자리표시로 보아 재료에서 뺐다(16회차 수정이 만든 것).
//   K17-1: 받는 쪽이 끊은 요청은 다시 읽지 않는다(실제 HTTP — 끊긴 앞 GET 을 서버가 끝까지 다시 읽어 이어 끌어 놓기에서 마지막 화면이 약 4배 늦었다).
//   T17-2: 관리자 503 계약을 행동으로 — 같은 법인 쓰기가 읽을 때마다 끼면 STABLE_TRIES 번 읽고 503 ledgerBusy · 다른 법인 쓰기로는 한 번만 읽는다(소스 글자 단언만이었다).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr17fix-'));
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

// ── M17-1 ──
test('M17-1: 주소 판정 표 — 구분자 숫자 이름은 주소 · 숫자와 점뿐인 몸(포트 · 0 · -1 · 정수 IP · 펌웨어 판 꼴)만 자리표시', () => {
  const h = (host) => M._hostOfServerForTest({ id: 'x', host });
  for (const a of ['10-20-30-40', '192_168_1_10', 'https://10-20-30-40:443', '010-020-030-040', '10_20_30_41', 'https://10-20-30-42/redfish/v1', '10-20-30', '1-2-3', '2023-10-15', 'bmc', 'r01', '::1', '2345::1'])
    assert.equal(h(a), a, `주소: ${a}`);
  // 38회차 R38S-1(정정): '10.0.0.1.' 은 끝 점(DNS 절대 이름)을 떼면 IPv4 다(WHATWG URL 도 끝 점을 떼고 IPv4 로 읽는다) — 17회차 표는 자리표시로 두었으나 이제 주소.
  //   몸은 `hostVariants` 와 같이 끝 점을 떼고 본다 — 뗀 꼴이 가림 바늘이 되므로 자리표시 판정도 같은 몸으로(아래 '1-2.' · '443.' 은 그대로 자리표시).
  assert.equal(h('10.0.0.1.'), '10.0.0.1.');
  // 숫자 · 점뿐(앞 '-' 하나) — 이름이 아니다(정수 IP · 포트 · 판 번호). 점 넷 IPv4 꼴은 라우트의 IPv4 판정이 따로 가린다.
  for (const p of ['443', '0', '-1', '100234', '1.2.3', '1.2.3.', '443.', 'N/A', 'n/a.', '1-1-1-1', ':443']) assert.equal(h(p), '', `자리표시: ${p}`);
  // 18회차 M18-1(결정): 구분자 숫자는 마디가 셋 이상일 때만 주소 — '1-2' · '12-3' · '10-20' 은 '랙 1-2' 같은 흔한 글을 가리는 바늘이 된다(과잉 가림 · 시리얼 400)
  for (const p of ['1-2', '12-3', '10-20', '1_2', 'https://10-20:443', '1-2.', 'https://10-20.:443']) assert.equal(h(p), '', `두 마디 구분자 숫자는 자리표시: ${p}`);
  // 18회차 M18-2(결정 · 그 전부터): 점 숫자 세 마디('10.20.30' — inet_aton 단축 IPv4)는 펌웨어 판('7.00.00')과 가를 수 없어 자리표시 — 노출을 감수한다(rack.md 18회차 '타협한 것')
  assert.equal(h('10.20.30'), '');
});

test('M17-1: 구분자 숫자 관리 이름이 든 이름은 조회 계정에 가린다 · 기록 관리가 지울 후보로 내놓지 않는다 · 시리얼 칸에 넣으면 400', async () => {
  RI.setCollectorServers('cm17', 'kr', [
    { id: 'cm17-a', name: 'cm17-a', host: '10-20-30-40', serviceTag: 'TAGM17A01', vcenterId: 'vc-a' },
    { id: 'cm17-b', name: 'cm17-b', host: '192_168_1_10', serviceTag: 'TAGM17B01', vcenterId: 'vc-a' },
    { id: 'cm17-c', name: 'cm17-c', host: 'https://010-020-030-040:443', serviceTag: 'TAGM17C01', vcenterId: 'vc-a' },
    { id: 'cm17-d', name: 'cm17-d', host: '10_20_30_41', serviceTag: 'TAGM17D01', vcenterId: 'vc-a' },
  ]);
  bumpSnap();
  for (const l of ['콘솔 10-20-30-40', '192_168_1_10 서버', 'BMC 010-020-030-040', '10_20_30_41 노드']) await addPlace('kr', { label: l });
  bumpSnap();
  const r = await roomOf(OP_A, W.kr.room);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const shown = r.body.places.map((p) => p.label);
  for (const w of ['10-20-30-40', '192_168_1_10', '010-020-030-040', '10_20_30_41']) assert.ok(!shown.some((l) => l.includes(w)), `'${w}' 원문이 조회 계정에 없다: ${JSON.stringify(shown)}`);
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(seen.statusCode, 200, JSON.stringify(seen.body));
  const stale = seen.body.stale.map((x) => x.key).join('\n');
  for (const w of ['10-20-30-40', '192_168_1_10', '010-020-030-040', '10_20_30_41']) assert.ok(!stale.includes(w), `${w} 는 지금 값(지울 후보 아님): ${stale.slice(0, 300)}`);
  // 시리얼 칸에 등록 관리 주소를 넣으면 저장하지 않는다(16회차 판은 '10-20-30-40' 을 받아 시리얼을 보는 판본에 원문)
  const w = W.kr; w.u += 1;
  const s = await op({ op: 'place.add', rackId: w.rack, rev: w.rev, place: { face: 'full', uStart: w.u, uSize: 1, kind: 'other', label: 'sx', serial: '10-20-30-40' } });
  assert.equal(s.statusCode, 400, `시리얼에 등록 주소: ${JSON.stringify(s.body)}`);
  w.u -= 1;
});

// ── T17-2 · K17-1 공용 ──
async function smallRoom(corp, name) {
  const site = (await okOp({ op: 'site.add', corpId: corp, name: `S17-${name}` })).id;
  const room = (await okOp({ op: 'room.add', siteId: site, name: `R17-${name}` })).id;
  const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: 'T', heightU: 42 } });
  await okOp({ op: 'place.add', rackId: k.id, rev: k.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: `t-${name}`, serial: `T17${name.toUpperCase()}SER1Q` } });
  const other = (await okOp({ op: 'room.add', siteId: site, name: `R17-${name}-other` })).id;
  return { room, other };
}
let renameN = 0;
const renameRoom = (id) => okOp({ op: 'room.rename', id, name: `RN-${(renameN += 1)}` });

// ── T17-2 ──
test('T17-2: 관리자 조회 — 같은 법인 쓰기가 읽을 때마다 끼면 STABLE_TRIES 번 읽고 503 ledgerBusy(섞인 응답을 보내지 않는다)', async () => {
  const { room, other } = await smallRoom('c3', 'busy');
  bumpSnap();
  let reads = 0;
  RT._setBeforeDupTotalsForTest(async () => { reads += 1; await renameRoom(other); });   // 같은 법인(c3)의 다른 전산실 — 법인 번호가 바뀐다
  let r;
  try { r = await roomOf(ADMIN, room); } finally { RT._setBeforeDupTotalsForTest(null); }
  assert.equal(reads, RT.STABLE_TRIES, `읽기 횟수 ${reads}`);
  assert.equal(r.statusCode, 503, JSON.stringify(r.body));
  assert.equal(r.body?.code, 'ledgerBusy', JSON.stringify(r.body));
  assert.ok(!Array.isArray(r.body?.places), '본문에 원장 자료를 싣지 않는다');
});

test('T17-2: 관리자 조회 — 다른 법인 쓰기로는 다시 읽지 않는다(한 번 · 200) · 쓰기가 한 번뿐이면 두 번 읽고 200(쓰기 뒤 시점)', async () => {
  const { room } = await smallRoom('c3', 'calm');
  bumpSnap();
  let reads = 0;
  RT._setBeforeDupTotalsForTest(async () => { reads += 1; await renameRoom(W.kr.room); });   // 다른 법인(kr)
  let r;
  try { r = await roomOf(ADMIN, room); } finally { RT._setBeforeDupTotalsForTest(null); }
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(reads, 1, `다른 법인 쓰기로 다시 읽음 ${reads}`);
  // 같은 법인 쓰기 한 번 — 다시 읽어 쓰기 뒤의 전산실 이름
  reads = 0;
  RT._setBeforeDupTotalsForTest(async () => { reads += 1; if (reads === 1) await okOp({ op: 'room.rename', id: room, name: 'CALM-AFTER' }); });
  try { r = await roomOf(ADMIN, room); } finally { RT._setBeforeDupTotalsForTest(null); }
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(reads, 2);
  assert.equal(r.body.room.name, 'CALM-AFTER');
});

// ── K17-1(실제 HTTP) ──
test('K17-1: 받는 쪽이 끊은 관리자 조회는 다시 읽지 않는다(실제 HTTP · 끊지 않으면 다시 읽는다 — 대조)', async () => {
  const express = (await import('express')).default;
  const app = express();
  let lastReq = null;
  app.use((req, _res, next) => { req.user = ADMIN; lastReq = req; next(); });
  const api = express.Router();
  RT.registerRack(api);
  app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  try {
    const { room, other } = await smallRoom('c3', 'gone');
    bumpSnap();
    // 대조 — 끊지 않으면 같은 법인 쓰기 한 번 뒤 다시 읽어 200
    let reads = 0;
    RT._setBeforeDupTotalsForTest(async () => { reads += 1; if (reads === 1) await renameRoom(other); });
    let res;
    try { res = await fetch(`${base}/tools/rack/room/${room}`); } finally { RT._setBeforeDupTotalsForTest(null); }
    assert.equal(res.status, 200, await res.text());
    assert.equal(reads, 2, '대조: 끊지 않은 요청은 다시 읽는다');
    // 끊은 요청 — 첫 읽기 도중 같은 법인 쓰기 + 받는 쪽이 끊는다 → 다시 읽지 않는다
    reads = 0;
    const ac = new AbortController();
    let serverSawGone = false;
    RT._setBeforeDupTotalsForTest(async () => {
      reads += 1;
      if (reads > 1) return;
      await renameRoom(other);
      ac.abort();
      for (let i = 0; i < 400 && !serverSawGone; i += 1) {   // 서버 쪽이 끊김을 볼 때까지(실측 수 ms)
        await new Promise((r) => setTimeout(r, 5));
        serverSawGone = lastReq?.res?.destroyed === true;
      }
    });
    const e = await fetch(`${base}/tools/rack/room/${room}`, { signal: ac.signal }).catch((x) => x);
    for (let i = 0; i < 100 && reads < 1; i += 1) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 50));   // 서버 처리기가 끝날 틈
    RT._setBeforeDupTotalsForTest(null);
    assert.equal(e?.name, 'AbortError');
    assert.ok(serverSawGone, '전제: 서버가 연결 끊김을 봤다');
    assert.equal(reads, 1, `끊긴 요청을 다시 읽음 ${reads}`);
  } finally { RT._setBeforeDupTotalsForTest(null); await new Promise((r) => srv.close(r)); }
});

// ── 18회차 T18-3: 끊김 판정 뒤의 계약 — 다시 읽지 않고 503(마지막 읽기 결과 = 섞인 응답을 돌려주지 않는다) ──
test('T18-3: 받는 쪽이 끊긴 관리자 조회(in-process) — 같은 법인 쓰기가 낀 첫 읽기 뒤 다시 읽지 않고 503 ledgerBusy · 본문에 원장 자료 없음', async () => {
  const { room, other } = await smallRoom('c3', 'gone2');
  bumpSnap();
  const res = { statusCode: 200, headers: {}, body: undefined, destroyed: false, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user: ADMIN, params: { id: room }, query: {}, body: {}, ip: '127.0.0.1', headers: {}, method: 'GET', originalUrl: `/api/tools/rack/room/${room}`, res, socket: { destroyed: false } };
  let reads = 0;
  RT._setBeforeDupTotalsForTest(async () => { reads += 1; if (reads === 1) { await renameRoom(other); res.destroyed = true; } });
  try { for (const h of routes.get('GET /tools/rack/room/:id')) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; } } finally { RT._setBeforeDupTotalsForTest(null); }
  assert.equal(reads, 1, `끊긴 요청을 다시 읽음 ${reads}`);
  assert.equal(res.statusCode, 503, JSON.stringify(res.body));
  assert.equal(res.body?.code, 'ledgerBusy');
  assert.ok(!Array.isArray(res.body?.places) && !res.body?.room, '마지막 읽기 결과(쓰기 앞뒤가 섞였을 수 있는 응답)를 돌려주지 않는다');
  // 대조 — 끊기지 않았으면 같은 순서에서 다시 읽어 200
  reads = 0; res.destroyed = false; res.statusCode = 200; res.body = undefined;
  RT._setBeforeDupTotalsForTest(async () => { reads += 1; if (reads === 1) await renameRoom(other); });
  try { for (const h of routes.get('GET /tools/rack/room/:id')) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; } } finally { RT._setBeforeDupTotalsForTest(null); }
  assert.equal(res.statusCode, 200, JSON.stringify(res.body).slice(0, 200));
  assert.equal(reads, 2);
});

// ── 18회차 M18-1(결정): 두 마디 구분자 숫자 host 는 바늘이 아니다 ──
test('M18-1: 원격 서버 host 가 두 마디 구분자 숫자(1-2 · 12-3)여도 "랙 1-2" 같은 글을 가리지 않고 관리자 시리얼 "1-2" 를 받는다', async () => {
  RI.setCollectorServers('cm18', 'kr', [
    { id: 'cm18-a', name: 'cm18-a', host: '1-2', serviceTag: 'TAGM18A01', vcenterId: 'vc-a' },
    { id: 'cm18-b', name: 'cm18-b', host: 'https://12-3:443', serviceTag: 'TAGM18B01', vcenterId: 'vc-a' },
  ]);
  bumpSnap();
  await addPlace('kr', { label: '랙 1-2 콘솔' });
  await addPlace('kr', { label: '12-3번 슬롯' });
  bumpSnap();
  const r = await roomOf(OP_A, W.kr.room);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const shown = r.body.places.map((p) => p.label);
  assert.ok(shown.includes('랙 1-2 콘솔') && shown.includes('12-3번 슬롯'), `과잉 가림 없음: ${JSON.stringify(shown)}`);
  const w = W.kr; w.u += 1;
  const s = await op({ op: 'place.add', rackId: w.rack, rev: w.rev, place: { face: 'full', uStart: w.u, uSize: 1, kind: 'other', label: 's18', serial: '1-2' } });
  assert.equal(s.statusCode, 200, `시리얼 1-2: ${JSON.stringify(s.body)}`);
  w.rev = s.body.rev;
});

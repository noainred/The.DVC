// 랙 실장도 — 2026-12-04 20회차(전체 디버깅 2회차 — 반증 3축) 확정분 수정의 회귀.
//   R20S-4 엣지(수집 서버) 서버 목록을 포탈이 켜진 뒤 아직 받지 못했으면 기록 관리가 엣지 값을 '지금 등록부에 없음' 으로 보여 지우게 했다(지우면 조회 계정에 원문) — 503 ·
//   R20S-3 수집 서버 목록 · 스캔 대역 · 법인 할당 · vCenter 첫 수집을 못 읽은 동안 서버를 '연결 안 됨' · 미배치 수로 단정했다 — 전산실 응답에 registryGaps(이유) ·
//   R20S-2 법인 목록 판정이 요청 입구에서만이었다(읽는 동안 못 읽게 되면 빈 법인 표로 판정) — 읽은 뒤에도 본다.
//   R20L-1 법인 색인 합이 캐시 상한을 넘으면 합친 색인을 요청마다 다시 만들었다 — 법인 표(label)를 열쇠로 · R20L-2 원장을 열 때마다 쓰기 잠금(판 번호 채우기) ·
//   R20L-4 업그레이드(3.78.0 이하 데모 표시)는 넣은 판의 내용으로 서명 · R20L-5 서명이 빈 옛 표시는 데모(경고 글과 같게) ·
//   R20W-1 실제 자료로 받아들이기(demo.accept) · R20W-2 데이터센터 · 전산실 · 랙 서명 비교를 목록 · 개수 · 전산실 응답에서 · R20W-7 랙 종류에는 데모 표시 없음 ·
//   R20W-5 엑셀 파일 이름(Content-Disposition filename*).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr20fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
// 수집 서버(엣지) 하나 — 끌어오기 대상(켜짐 · 주소 있음 · 데모 아님). 엣지 서버 목록은 메모리에만 있다(포탈이 켜진 뒤 첫 수집 전에는 비어 있다).
fs.writeFileSync(path.join(tmp, 'collectors.json'), JSON.stringify({ collectors: [{ id: 'c-edge1', name: 'edge1', url: 'https://edge1.example:8443', token: 'tok', datacenter: '', datacenterId: 'kr' }] }));
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const colReg = await import(`${S}/collector/registry.js`);
const scanRanges = await import(`${S}/idrac/scanRanges.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const JR = await import(`${S}/util/jsonFileRead.js`);
const audit = await import(`${S}/audit.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
const { isMockMode } = await import(`${S}/mock/demo/flags.js`);
after(() => R._closeForTest());
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
const OP_A = U('op-a', 'operator', ['vc-a']);
const ADMIN_B = U('admin-b', 'admin', ['vc-b']);   // us 만 보는 범위 관리자
const ADMIN_WB = { username: 'admin-wb', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: ['vc-b'] } };   // 전부 보되 us 만 쓰는 관리자
const VCS = ['a', 'b'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = (extra = {}) => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [], ...extra }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
registry.importServers([{ id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' }]);
const pushEdge = () => RI.setCollectorServers('c-edge1', '', RI.sanitizeRemoteServers([{ id: 'e-1', name: 'edge-srv', host: 'idrac-e1.edge.example', serviceTag: 'EDG0001' }]).servers);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
const revOf = async (room) => (await R.getRoom(room)).room.rev;
const CF = (n) => path.join(tmp, n);
const W = {};

/** 파일 하나를 읽기 오류(디렉터리)로 바꾼 채 fn — 끝나면 되돌리고 읽기 재시도 시계를 넘긴다. */
async function unreadable(name, fn, errOf) {
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  const keep = fs.readFileSync(CF(name));
  fs.rmSync(CF(name), { force: true }); fs.mkdirSync(CF(name));
  clock += JR.READ_RETRY_MS + 1000;
  try { await fn(); } finally {
    fs.rmSync(CF(name), { recursive: true, force: true }); fs.writeFileSync(CF(name), keep);
    clock += JR.READ_RETRY_MS + 1000;
    try { errOf(); } finally { JR._setJsonFileLoadClockForTest(); }
  }
}

test('준비 — kr(서버 하나 · 엣지 주소를 적은 장비 하나) · us(장비 하나) · 엣지 목록 받음', async () => {
  assert.equal(isMockMode(), false, '전제: 실서비스');
  pushEdge();
  for (const c of ['kr', 'us']) {
    const site = (await okOp({ op: 'site.add', corpId: c, name: `S-${c}` })).id;
    const room = (await okOp({ op: 'room.add', siteId: site, name: `R-${c}` })).id;
    const k = await okOp({ op: 'rack.add', roomId: room, rev: 0, rack: { name: `A-${c}`, heightU: 42 } });
    W[c] = { site, room, rack: k.id, rev: k.rev, u: 0 };
  }
  const put = async (c, place) => { const w = W[c]; w.u += 1; const p = await okOp({ op: 'place.add', rackId: w.rack, rev: w.rev, place: { face: 'full', uStart: w.u, uSize: 1, ...place } }); w.rev = p.rev; return p.id; };
  W.kr.linked = await put('kr', { kind: 'server', label: 'web-1', serial: 'SVA0001' });
  W.kr.kvm = await put('kr', { kind: 'other', label: 'kvm idrac-e1.edge.example' });
  W.us.box = await put('us', { kind: 'other', label: 'us-box', serial: 'USX0BOX01Q' });
  bumpSnap();
  const r = await roomOf(OP_A, W.kr.room);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.ok(!r.body.places.find((p) => p.id === W.kr.kvm).label.includes('idrac-e1.edge.example'), '전제: 엣지 주소는 가려진다');
  assert.ok(!('registryUnreadable' in r.body));
});

// ── R20S-4 · R20S-3 ──
test('R20S-4: 엣지 목록을 아직 받지 못했으면(포탈이 켜진 뒤 첫 수집 전) 기록 관리 · 지우기는 503 — 엣지 값이 지울 후보로 나오지 않는다 · 조회 계정 가림은 그대로', async () => {
  RI.clearCollectorServers('c-edge1');   // 중앙 재시작 직후와 같은 꼴(DB 기록은 그대로)
  bumpSnap();
  try {
    assert.ok(M.fleetSourceGaps().some((g) => g.code === 'remotePending' && g.material), '전제: 받지 못한 엣지 목록 = 재료 틈');
    const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
    assert.equal(seen.statusCode, 503, JSON.stringify(seen.body).slice(0, 300));
    assert.equal(seen.body.code, 'registryUnreadable');
    assert.match(seen.body.reason, /수집 서버\(엣지\)가 보고한 서버 목록/);
    assert.ok(!JSON.stringify(seen.body).includes('idrac-e1.edge.example'), '지울 후보를 싣지 않는다');
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'idrac-e1.edge.example' }] });
    assert.equal(f.statusCode, 503, JSON.stringify(f.body));
    assert.equal(f.body.code, 'registryUnreadable', '지우지 않는다');
    const v = await roomOf(OP_A, W.kr.room);
    assert.equal(v.statusCode, 200);
    assert.ok(!v.body.places.find((p) => p.id === W.kr.kvm).label.includes('idrac-e1.edge.example'), '기록이 남아 조회 계정에는 여전히 가려진다');
    assert.equal(v.body.registryUnreadable, true, '엣지 목록 없이 판정한 연결 · 미배치는 단정하지 않는다');
    assert.ok(v.body.registryGaps.some((g) => g.includes('아직 받지 못함')), JSON.stringify(v.body.registryGaps));
  } finally { pushEdge(); bumpSnap(); }
  const back = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(back.statusCode, 200, '엣지 목록을 받으면 다시 연다');
  assert.ok(!(back.body.stale || []).some((x) => x.key === 'idrac-e1.edge.example'), '지금 엣지 값은 지울 후보가 아니다');
});

test('R20S-4: 끈 수집 서버 · 주소 없는 수집 서버는 기다리지 않는다(끌어오기 대상만)', async () => {
  RI.clearCollectorServers('c-edge1');
  const keep = fs.readFileSync(CF('collectors.json'));
  try {
    fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: [{ id: 'c-edge1', name: 'edge1', url: 'https://edge1.example:8443', token: 'tok', enabled: false, datacenterId: 'kr' }] }));
    colReg.registryLoadError?.();
    assert.ok(!M.fleetSourceGaps().some((g) => g.code === 'remotePending'), '꺼진 수집 서버는 틈이 아니다');
  } finally { fs.writeFileSync(CF('collectors.json'), keep); pushEdge(); bumpSnap(); }
  assert.ok(!M.fleetSourceGaps().some((g) => g.code === 'remotePending'));
});

test('R20S-3 · 흡수 배선: 서버 목록 재료를 다 읽지 못한 흡수는 어느 종류도 지금 값 전부로 넘기지 않는다(메모리 몫이 넘쳐도 못 읽은 재료의 값을 버리지 않게 — N8-3 규칙)', async () => {
  await M.absorbFleet(null, { forceInv: true });
  assert.deepEqual(M._lastAbsorbCompleteForTest(), { h: true, t: true }, '다 읽었으면 지금 값 전부');
  await unreadable('collectors.json', async () => {
    await M.absorbFleet(null, { forceInv: true });
    assert.deepEqual(M._lastAbsorbCompleteForTest(), { h: false, t: false }, '수집 서버 목록을 못 읽었으면 어느 종류도 아니다');
  }, () => colReg.registryLoadError());
  RI.clearCollectorServers('c-edge1');
  try {
    await M.absorbFleet(null, { forceInv: true });
    assert.deepEqual(M._lastAbsorbCompleteForTest(), { h: false, t: false }, '엣지 목록을 아직 받지 못했어도');
  } finally { pushEdge(); }
  await M.absorbFleet(null, { forceInv: true });
  assert.deepEqual(M._lastAbsorbCompleteForTest(), { h: true, t: true });
});

test('R20S-3: 수집 서버 목록(collectors.json)을 못 읽으면 — 기록 관리 · 지우기 503 · 전산실은 보이되 이유(registryGaps) · 연결 unknown · 미배치 null', async () => {
  await unreadable('collectors.json', async () => {
    bumpSnap();
    assert.ok(colReg.registryLoadError(), '전제: 수집 서버 목록을 못 읽는다');
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'idrac-e1.edge.example' }] });
    assert.equal(f.statusCode, 503, JSON.stringify(f.body));
    assert.match(f.body.reason, /수집 서버\(엣지\) 목록/);
    assert.equal((await call('GET /tools/rack/mask-seen', { user: ADMIN })).statusCode, 503);
    for (const user of [ADMIN, OP_A]) {
      const v = await roomOf(user, W.kr.room);
      assert.equal(v.statusCode, 200, JSON.stringify(v.body));
      assert.equal(v.body.registryUnreadable, true);
      assert.ok(v.body.registryGaps.includes('수집 서버(엣지) 목록'), JSON.stringify(v.body.registryGaps));
      assert.equal(v.body.unplacedTotal, null, '미배치 수를 단정하지 않는다');
    }
  }, () => colReg.registryLoadError());
  bumpSnap();
  assert.ok(!('registryUnreadable' in (await roomOf(ADMIN, W.kr.room)).body));
});

test('R20S-3: 스캔 대역을 못 읽으면 — 전산실은 이유와 함께 단정하지 않는다 · 기록 지우기는 막지 않는다(서버 목록 재료가 아니라 법인 귀속 재료)', async () => {
  scanRanges.saveScanRanges({ datacenterId: 'kr', ranges: ['10.77.0.0/24'], username: 'root', password: 'x' });
  await unreadable(path.basename(scanRanges.SCAN_RANGES_FILE || 'idrac-scan-ranges.json'), async () => {
    bumpSnap();
    assert.ok(scanRanges.scanRangesLoadError(), '전제: 스캔 대역을 못 읽는다');
    const gaps = M.fleetSourceGaps();
    assert.ok(gaps.some((g) => g.code === 'scanRanges' && !g.material));
    assert.equal(M.materialGapOf(gaps), null, '재료 틈은 아니다');
    const v = await roomOf(ADMIN, W.kr.room);
    assert.equal(v.body.registryUnreadable, true);
    assert.ok(v.body.registryGaps.includes('iDRAC 스캔 대역'));
    assert.equal((await call('GET /tools/rack/mask-seen', { user: ADMIN })).statusCode, 200, '기록 관리는 열린다');
  }, () => scanRanges.scanRangesLoadError());
  bumpSnap();
});

test('R20S-3: vCenter 첫 수집 전 · 법인 할당을 못 읽음 — 이유가 따로 실린다', async () => {
  bumpSnap({ initial: true });
  try {
    const v = await roomOf(ADMIN, W.kr.room);
    assert.equal(v.body.registryUnreadable, true);
    assert.ok(v.body.registryGaps.includes('vCenter 첫 수집(아직 끝나지 않음)'), JSON.stringify(v.body.registryGaps));
  } finally { bumpSnap(); }
  assert.ok(!('registryGaps' in (await roomOf(ADMIN, W.kr.room)).body), '첫 수집이 끝나면 이유가 없다');
});

// ── R20S-2 ──
test('R20S-2: 읽는 동안 법인 목록을 못 읽게 되면 503(입구만 보면 빈 법인 표로 판정한 응답이 나갔다)', async () => {
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  const keep = fs.readFileSync(CF('datacenters.json'));
  RT._setAfterViewerForTest(async (i) => {
    if (i !== 0) return;
    fs.rmSync(CF('datacenters.json'), { force: true }); fs.mkdirSync(CF('datacenters.json'));
    clock += JR.READ_RETRY_MS + 1000;
  });
  try {
    for (const user of [ADMIN, OP_A]) {
      const r = await roomOf(user, W.kr.room);
      assert.equal(r.statusCode, 503, `${user.username}: ${JSON.stringify(r.body).slice(0, 200)}`);
      assert.equal(r.body.code, 'settingsUnreadable');
      fs.rmSync(CF('datacenters.json'), { recursive: true, force: true }); fs.writeFileSync(CF('datacenters.json'), keep);
      clock += JR.READ_RETRY_MS + 1000; dc.datacentersLoadError();
    }
  } finally {
    RT._setAfterViewerForTest(null);
    fs.rmSync(CF('datacenters.json'), { recursive: true, force: true }); fs.writeFileSync(CF('datacenters.json'), keep);
    clock += JR.READ_RETRY_MS + 1000; dc.datacentersLoadError(); JR._setJsonFileLoadClockForTest();
  }
  assert.equal((await roomOf(OP_A, W.kr.room)).statusCode, 200);
});

// ── R20L-1 ──
test('R20L-1: 법인 색인 합이 캐시 상한을 넘어도 — 같은 원장이면 합친 색인을 다시 만들지 않는다 · 한 법인 쓰기 뒤에는 한 번만 · 가림 결과는 같다', async () => {
  M._dropIndexForTest();
  M._setCorpIdxMaxForTest(1);   // 법인 둘이 다 담기지 못한다(ⓕ — 19회차 판은 여기서 요청마다 다시 합쳤다)
  try {
    const label = async () => (await roomOf(OP_A, W.kr.room)).body.places.map((p) => p.label).join('|');
    const first = await label();
    const b0 = M._allIdxBuildsForTest();
    for (let i = 0; i < 3; i += 1) assert.equal(await label(), first);
    assert.equal(M._allIdxBuildsForTest(), b0, '같은 원장이면 합친 색인을 다시 만들지 않는다');
    await okOp({ op: 'rack.update', id: W.us.rack, rev: await revOf(W.us.room), rack: { role: 'r20' } });
    await label(); await label();
    assert.equal(M._allIdxBuildsForTest(), b0 + 1, '다른 법인 쓰기 하나 뒤에는 한 번');
    // 새 시리얼이 다른 법인에 들어오면 합친 색인에도 들어간다(캐시가 낡지 않는다)
    const p = await okOp({ op: 'place.add', rackId: W.us.rack, rev: await revOf(W.us.room), place: { face: 'full', uStart: 20, uSize: 1, kind: 'other', label: 'us-2', serial: 'USNEW2001Q' } });
    await okOp({ op: 'place.update', id: W.kr.kvm, rev: await revOf(W.kr.room), place: { label: 'kvm idrac-e1.edge.example from USNEW2001Q' } });
    const after = await label();
    assert.ok(!after.includes('USNEW2001Q'), `다른 법인에 새로 들어온 시리얼도 가린다: ${after}`);
    await okOp({ op: 'place.update', id: W.kr.kvm, rev: await revOf(W.kr.room), place: { label: 'kvm idrac-e1.edge.example' } });
    await okOp({ op: 'place.remove', id: p.id, rev: await revOf(W.us.room) });
  } finally { M._setCorpIdxMaxForTest(); M._dropIndexForTest(); }
});

test('R20L-1: 합친 색인 캐시 열쇠는 법인 목록까지(표가 같아도 다른 법인 묶음은 다시 만든다) · 늦게 끝난 옛 표의 합치기는 새 표의 캐시를 덮지 않는다(ⓖ)', async () => {
  M._dropIndexForTest();
  const keysOf = (ix) => [...ix.set].sort();
  // 다른 법인끼리 표가 같은 일은 흔하다(법인 표 = 핸들 . 전체 . 그 법인 쓰기 수) — 같은 표를 준 두 묶음
  const L = R.ledgerCorpLabel('kr');
  const a = await M.ledgerSerialIndex(['kr'], { labelOf: () => L });
  const b = await M.ledgerSerialIndex(['us'], { labelOf: () => L });
  assert.deepEqual(keysOf(b), keysOf(await M.corpSerialIndex('us')), '표가 같아도 법인 묶음이 다르면 그 묶음의 색인');
  assert.notDeepEqual(keysOf(a), keysOf(b), '전제: 두 법인의 시리얼이 다르다');
  // ⓖ: 쓰기 앞에서 시리얼을 읽은 합치기(A)가 늦게 끝나도 그 사이 새 표로 담긴 캐시(B)를 덮지 않는다 — 양보 지점에서 A 를 멈춰 순서를 만든다
  M._dropIndexForTest();
  let release; const gate = new Promise((r) => { release = r; });
  let held = 0;
  const pauseA = async () => { held += 1; await gate; };
  const A = M.ledgerSerialIndex(['kr'], { pause: pauseA });
  for (let i = 0; i < 50 && !held; i += 1) await new Promise((r) => setImmediate(r));
  assert.ok(held > 0, '전제: A 가 양보 지점에서 멈췄다');
  const old = R.ledgerCorpLabel('kr');
  await okOp({ op: 'rack.update', id: W.kr.rack, rev: await revOf(W.kr.room), rack: { role: 'r20g' } });
  assert.notEqual(R.ledgerCorpLabel('kr'), old, '전제: 쓰기가 표를 올렸다');
  await M.ledgerSerialIndex(['kr']);                 // B — 새 표로 담는다
  release(); await A;                                 // A — 옛 표로 합친 것이 이제 끝난다(합치기 수는 A 가 멈춘 자리에 따라 여기서 오를 수 있다)
  const b0 = M._allIdxBuildsForTest();
  await M.ledgerSerialIndex(['kr']);
  assert.equal(M._allIdxBuildsForTest(), b0, '새 표 캐시가 그대로 답한다(늦게 끝난 옛 표 합치기가 덮었으면 다시 만든다)');
  await okOp({ op: 'rack.update', id: W.kr.rack, rev: await revOf(W.kr.room), rack: { role: '' } });
  M._dropIndexForTest();
});

// ── R20L-2 ──
test('R20L-2: 다른 연결이 쓰기 잠금을 쥔 동안에도 원장이 열린다(판 번호 채우기는 채울 것이 있을 때만 쓴다)', async () => {
  R._closeForTest();
  const hold = new DatabaseSync(process.env.RACK_DB);
  hold.exec('BEGIN IMMEDIATE');
  try {
    const t0 = Date.now();
    const db = await R.openRackDb();
    assert.ok(db, `열린다: ${R.rackDbError()?.message || R.rackDbError() || ''}`);
    assert.ok(Date.now() - t0 < 1500, `잠금을 기다리지 않는다(${Date.now() - t0}ms)`);
    assert.ok((await R.listTree(null)).sites.length >= 2, '읽힌다');
  } finally { hold.exec('ROLLBACK'); hold.close(); }
  R._closeForTest();
  // 채울 것이 있으면 채운다(업그레이드 길은 그대로)
  const raw = new DatabaseSync(process.env.RACK_DB);
  raw.exec("UPDATE rack_version SET seq = NULL WHERE corp_id = 'us'");
  raw.close();
  const db = await R.openRackDb();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rack_version WHERE seq IS NULL').get().n, 0);
});

// ── R20W-2 · R20W-7 ── 데모 표시(서명) — 종류마다 목록 · 개수 · 전산실 응답
async function markDemo(kinds, ver = 1) {
  const db = await R.openRackDb();
  const ins = db.prepare('INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES (?, ?, ?, ?)');
  for (const [kind, table, id] of kinds) ins.run(kind, id, ver, R.demoSigOf(kind, db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)));
}
const treeOf = async (user = ADMIN) => (await call('GET /tools/rack', { user })).body;
const leftOf = (t, c) => t.demoLeft.find((x) => x.corpId === c) || { places: 0, racks: 0, rooms: 0, sites: 0 };

test('R20W-2: 데이터센터 · 전산실 · 랙 · 장비 — 이름을 고치면 목록 표시 · 남은 개수 · 전산실 응답에서 빠지고 되돌리면 다시', async () => {
  const krVer = (await R.listVersions('kr')).at(-1).id;
  await markDemo([['site', 'rack_site', W.kr.site], ['room', 'rack_room', W.kr.room], ['rack', 'rack_rack', W.kr.rack], ['place', 'rack_place', W.kr.linked]], 900001);
  const t0 = await treeOf();
  assert.deepEqual(leftOf(t0, 'kr'), { corpId: 'kr', places: 1, racks: 1, rooms: 1, sites: 1 });
  const cases = [
    ['site', 'sites', () => okOp({ op: 'site.rename', id: W.kr.site, name: 'S-kr-real' }), () => okOp({ op: 'site.rename', id: W.kr.site, name: 'S-kr' }),
      (t) => t.sites.find((s) => s.id === W.kr.site).demo === true, (v) => v.site.demo === true],
    ['room', 'rooms', () => okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr-real' }), () => okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr' }),
      (t) => t.rooms.find((s) => s.id === W.kr.room).demo === true, (v) => v.room.demo === true],
    ['rack', 'racks', async () => okOp({ op: 'rack.update', id: W.kr.rack, rev: await revOf(W.kr.room), rack: { name: 'A-kr-real' } }), async () => okOp({ op: 'rack.update', id: W.kr.rack, rev: await revOf(W.kr.room), rack: { name: 'A-kr' } }),
      null, (v) => v.racks.find((k) => k.id === W.kr.rack).demo === true],
    ['place', 'places', async () => okOp({ op: 'place.update', id: W.kr.linked, rev: await revOf(W.kr.room), place: { model: 'R750-real' } }), async () => okOp({ op: 'place.update', id: W.kr.linked, rev: await revOf(W.kr.room), place: { model: '' } }),
      null, (v) => v.places.find((p) => p.id === W.kr.linked).demo === true],
  ];
  for (const [kind, key, change, undo, inTree, inRoom] of cases) {
    await change();
    let t = await treeOf(); let v = (await roomOf(OP_A, W.kr.room)).body;
    assert.equal(leftOf(t, 'kr')[key], 0, `${kind}: 고치면 남은 개수에서 빠진다`);
    if (inTree) assert.equal(inTree(t), false, `${kind}: 목록 표시가 빠진다`);
    assert.equal(inRoom(v), false, `${kind}: 전산실 응답 표시가 빠진다`);
    await undo();
    t = await treeOf(); v = (await roomOf(OP_A, W.kr.room)).body;
    assert.equal(leftOf(t, 'kr')[key], 1, `${kind}: 되돌리면 다시 센다`);
    if (inTree) assert.equal(inTree(t), true, `${kind}: 목록 표시`);
    assert.equal(inRoom(v), true, `${kind}: 전산실 응답 표시`);
  }
  assert.ok(krVer);
});

test('R20W-7: 랙 종류에는 데모 표시를 싣지 않는다 · 정리가 지우지 못한(쓰는 랙이 남은) 데모 종류는 표시도 지운다', async () => {
  const t = await okOp({ op: 'type.add', name: 'DEMO-48U', heightU: 48 });
  const k = await okOp({ op: 'rack.add', roomId: W.us.room, rev: await revOf(W.us.room), rack: { name: 'T-us', typeId: t.id } });
  const db = await R.openRackDb();
  db.prepare("INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES ('type', ?, 0, ?)").run(t.id, R.demoSigOf('type', { name: 'DEMO-48U' }));
  assert.equal((await treeOf()).types.find((x) => x.id === t.id).demo, undefined, '목록에 싣지 않는다');
  assert.equal(await R.demoRowsLeft(), true);
  const out = await R.demoPurge();
  assert.equal(out.types, 0, '쓰는 랙이 있어 지우지 않는다');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_demo WHERE id = ?").get(t.id).n, 0, '표시도 지운다(사람 자료)');
  assert.equal(await R.demoRowsLeft(), false);
  await okOp({ op: 'rack.remove', id: k.id, rev: await revOf(W.us.room) });
  await okOp({ op: 'type.remove', id: t.id });
});

// ── R20W-1 ──
test('R20W-1: 실제 자료로 받아들이기 — 관리자 ∧ 법인 쓰기 범위 · 법인 표시 전부(지금 원장에 없는 행 · 법인 표시 포함) · 원장 내용 · 판은 그대로 · 이력 · 되돌려도 다시 데모가 아니다', async () => {
  // kr 표시(900001) + 지금 원장에 없는 장비 표시(되돌리기로 돌아올 수 있는 것) + 법인 표시 · us 표시(따로 남는다)
  const db = await R.openRackDb();
  db.prepare("INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES ('place', 'gone-place-1', 900001, 'x'), ('corp', 'kr', 900001, '')").run();
  await markDemo([['place', 'rack_place', W.us.box]], 900002);
  const vers0 = (await R.listVersions('kr')).length;
  const rev0 = await revOf(W.kr.room);
  // 권한: 운영자 403 · 범위 밖 관리자 404 · 모르는 법인 404
  assert.equal((await op({ op: 'demo.accept', corpId: 'kr' }, OP_A)).statusCode, 403);
  assert.equal((await op({ op: 'demo.accept', corpId: 'kr' }, ADMIN_B)).statusCode, 404);
  assert.equal((await op({ op: 'demo.accept', corpId: 'kr' }, ADMIN_WB)).statusCode, 403, '볼 수 있어도 그 법인 쓰기 범위 밖이면 403');
  assert.equal((await op({ op: 'demo.accept', corpId: 'zz' })).statusCode, 404);
  assert.equal((await op({ op: 'demo.accept', corpId: '' })).statusCode, 404);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_demo WHERE ver = 900001 OR (kind = 'corp' AND id = 'kr')").get().n, 6, '전제: 거절된 요청은 지우지 않았다');
  const lab0 = R.ledgerCorpLabel('kr'); const labUs0 = R.ledgerCorpLabel('us');
  const aud0 = audit.auditEntriesWithAction('rack.demo.accept').length;
  const r = await okOp({ op: 'demo.accept', corpId: 'kr' });
  assert.notEqual(R.ledgerCorpLabel('kr'), lab0, '표시를 지운 쓰기는 그 법인 쓰기 번호를 올린다(번호를 안 올리는 쓰기 금지 — 읽기 맞춤 · 색인 캐시)');
  assert.equal(R.ledgerCorpLabel('us'), labUs0, '다른 법인 번호는 그대로');
  const au = audit.auditEntriesWithAction('rack.demo.accept');
  assert.equal(au.length, aud0 + 1, '감사 한 줄');
  assert.ok(au.at(-1).detail.includes('6'), JSON.stringify(au.at(-1)));
  assert.equal(r.removed, 6, `법인 · 데이터센터 · 전산실 · 랙 · 장비 · 없는 장비: ${JSON.stringify(r)}`);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_demo WHERE ver = 900001 OR (kind = 'corp' AND id = 'kr')").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_demo WHERE id = ?").get(W.us.box).n, 1, '다른 법인 표시는 그대로');
  const t = await treeOf();
  assert.deepEqual(leftOf(t, 'kr').places, 0);
  assert.ok(!t.sites.some((s) => s.demo) && !t.rooms.some((s) => s.demo && s.siteId === W.kr.site));
  const v = (await roomOf(ADMIN, W.kr.room)).body;
  assert.ok(!v.site.demo && !v.room.demo && !v.racks.some((k) => k.demo) && !v.places.some((p) => p.demo));
  assert.equal((await R.listVersions('kr')).length, vers0, '판을 남기지 않는다(원장 내용이 바뀌지 않았다)');
  assert.equal(await revOf(W.kr.room), rev0, 'rev 를 올리지 않는다');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_log WHERE corp_id = 'kr' AND room_id = '' AND action = 'demo.accept'").get().n, 1, '법인 이력 한 줄(전산실 이력이 아니다)');
  // 되돌리기로 옛 판이 돌아와도 데모가 아니다(표시를 지웠다)
  const vs = await R.listVersions('kr');
  await okOp({ op: 'version.restore', corpId: 'kr', versionId: vs[1].id, expectLatestId: vs[0].id });   // 바로 앞 판(전산실 · 장비가 있는 판)
  const v2 = (await roomOf(ADMIN, W.kr.room)).body;
  assert.ok(!v2.places.some((p) => p.demo) && !v2.room.demo);
  await okOp({ op: 'version.restore', corpId: 'kr', versionId: vs[0].id, expectLatestId: (await R.listVersions('kr'))[0].id });
  // 다시 하면 지울 것이 없다(감사 없음 · 번호 그대로)
  const lab1 = R.ledgerCorpLabel('kr'); const aud1 = audit.auditEntriesWithAction('rack.demo.accept').length;
  assert.equal((await okOp({ op: 'demo.accept', corpId: 'kr' })).removed, 0);
  assert.equal(R.ledgerCorpLabel('kr'), lab1, '지울 것이 없으면 번호를 올리지 않는다');
  assert.equal(audit.auditEntriesWithAction('rack.demo.accept').length, aud1, '지울 것이 없으면 감사도 없다');
  // 법인 표시가 없는 법인(실서비스 정리가 사람 손이 닿았다고 법인 표시만 지운 법인 — 받아들이기가 가장 쓰일 경우)도 행의 표시로 판 id 를 모아 지운다
  await markDemo([['site', 'rack_site', W.kr.site], ['room', 'rack_room', W.kr.room], ['rack', 'rack_rack', W.kr.rack], ['place', 'rack_place', W.kr.linked]], 900005);
  db.prepare("INSERT OR REPLACE INTO rack_demo (kind, id, ver, sig) VALUES ('place', 'gone-place-5', 900005, 'x')").run();
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rack_demo WHERE kind = 'corp' AND id = 'kr'").get().n, 0, '전제: 법인 표시 없음');
  assert.equal(leftOf(await treeOf(), 'kr').places, 1, '전제: 데모 장비가 보인다');
  assert.equal((await okOp({ op: 'demo.accept', corpId: 'kr' })).removed, 5, '데이터센터 · 전산실 · 랙 · 장비 · 지금 없는 장비');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rack_demo WHERE ver = 900005').get().n, 0);
  assert.deepEqual(leftOf(await treeOf(), 'kr'), { places: 0, racks: 0, rooms: 0, sites: 0 });
  // 데모(mock) 모드에서는 하지 않는다
  setDataSource('mock');
  try {
    if (isMockMode()) {
      const m = await op({ op: 'demo.accept', corpId: 'us' });
      assert.equal(m.statusCode, 409, JSON.stringify(m.body));
    }
  } finally { setDataSource('live'); }
  assert.equal(isMockMode(), false);
});

// ── R20L-4 · R20L-5 ── 업그레이드(3.78.0 이하 — 서명 칸이 없던 데모 표시)
test('R20L-4: 업그레이드는 넣은 판의 내용으로 서명 — 업그레이드 전에 고친 장비 · 뺀 장비도 판을 되돌리면 다시 데모 · 이름을 바꾼 전산실은 지금은 데모 아님', async () => {
  const db = await R.openRackDb();
  db.prepare('DELETE FROM rack_demo').run();
  // '넣은 판' = 지금 원장의 판(장비 셋 — 그대로 · 고칠 것 · 뺄 것)
  const put = async (label, serial) => (await okOp({ op: 'place.add', rackId: W.kr.rack, rev: await revOf(W.kr.room), place: { face: 'full', uStart: 30 + (W.kr.u += 1), uSize: 1, kind: 'other', label, serial } })).id;
  const keep = await put('seed-keep', 'SEEDK001Q');
  const edited = await put('seed-edit', 'SEEDE001Q');
  const removed = await put('seed-gone', 'SEEDG001Q');
  const seedVer = db.prepare("SELECT id FROM rack_version WHERE corp_id = 'kr' ORDER BY id DESC LIMIT 1").get().id;
  const seedSeq = (await R.listVersions('kr'))[0].id;
  // 3.78.0 의 꼴: 법인 · 장비 표시만(서명 NULL) — 고친 장비는 그 판이 표시를 지웠다 · 뺀 장비는 표시가 남았다
  db.prepare("INSERT INTO rack_demo (kind, id, ver, sig) VALUES ('corp', 'kr', ?, NULL), ('place', ?, ?, NULL), ('place', ?, ?, NULL)").run(seedVer, keep, seedVer, removed, seedVer);
  db.prepare("INSERT INTO rack_demo (kind, id, ver, sig) VALUES ('place', ?, ?, NULL)").run(W.kr.linked, seedVer);
  await okOp({ op: 'place.update', id: edited, rev: await revOf(W.kr.room), place: { label: 'seed-edit-real' } });
  await okOp({ op: 'place.remove', id: removed, rev: await revOf(W.kr.room) });
  await okOp({ op: 'room.rename', id: W.kr.room, name: 'R-kr-renamed' });
  // R20L-5: 업그레이드 전(서명 NULL) — 예전처럼 장비 표시만 보고 데모(경고 글 '예전처럼' 과 같다)
  let v = (await roomOf(ADMIN, W.kr.room)).body;
  assert.equal(v.places.find((p) => p.id === keep).demo, true, '서명이 빈 옛 표시는 데모');
  R._closeForTest();
  await R.openRackDb();
  const db2 = await R.openRackDb();
  const rows = Object.fromEntries(db2.prepare('SELECT kind, id, sig FROM rack_demo').all().map((r) => [`${r.kind}:${r.id}`, r.sig]));
  assert.equal(db2.prepare('SELECT COUNT(*) AS n FROM rack_demo WHERE sig IS NULL').get().n, 0, '서명 없는 표시가 남지 않는다');
  for (const id of [keep, edited, removed]) assert.ok(rows[`place:${id}`], `넣은 판의 장비는 모두 표시(${id})`);
  assert.ok(rows[`room:${W.kr.room}`] && rows[`site:${W.kr.site}`] && rows[`rack:${W.kr.rack}`], '데이터센터 · 전산실 · 랙도 넣은 판 내용으로');
  assert.equal(rows['corp:kr'], '');
  v = (await roomOf(ADMIN, W.kr.room)).body;
  assert.equal(v.places.find((p) => p.id === keep).demo, true);
  assert.ok(!v.places.find((p) => p.id === edited).demo, '고친 장비는 지금 데모가 아니다');
  assert.ok(!v.room.demo, '이름을 바꾼 전산실은 지금 데모가 아니다');
  assert.equal(v.site.demo, true);
  // 넣은 판으로 되돌리면 고친 장비 · 뺀 장비 · 전산실 이름이 돌아오고 데모다(19회차 판은 지금 내용으로 서명해 둘이 데모가 아니었다)
  await okOp({ op: 'version.restore', corpId: 'kr', versionId: seedSeq, expectLatestId: (await R.listVersions('kr'))[0].id });
  v = (await roomOf(ADMIN, W.kr.room)).body;
  for (const id of [keep, edited, removed]) assert.equal(v.places.find((p) => p.id === id)?.demo, true, `판으로 돌아온 장비는 데모(${id})`);
  assert.equal(v.room.demo, true);
  // 넣은 판이 잘렸으면(판 없음) 남은 장비 표시는 지금 내용으로 · 행이 없는 표시는 지운다
  const db3 = await R.openRackDb();
  db3.prepare('DELETE FROM rack_demo').run();
  db3.prepare("INSERT INTO rack_demo (kind, id, ver, sig) VALUES ('place', ?, 999999, NULL), ('place', 'no-such-row', 999999, NULL)").run(keep);
  R._closeForTest();
  const db4 = await R.openRackDb();
  assert.equal(db4.prepare("SELECT sig FROM rack_demo WHERE kind = 'place' AND id = ?").get(keep).sig, R.demoSigOf('place', db4.prepare('SELECT * FROM rack_place WHERE id = ?').get(keep)));
  assert.equal(db4.prepare("SELECT COUNT(*) AS n FROM rack_demo WHERE id = 'no-such-row'").get().n, 0);
  db4.prepare('DELETE FROM rack_demo').run();
});

// ── R20W-5 ──
test('R20W-5: 엑셀 파일 이름 — Content-Disposition filename* = rack-<데이터센터>-<전산실>.xlsx(위험 글자는 _)', async () => {
  await okOp({ op: 'room.rename', id: W.us.room, name: 'R/us 2층' });
  const x = await call('GET /tools/rack/room/:id/xlsx', { user: ADMIN, params: { id: W.us.room } });
  assert.equal(x.statusCode, 200, JSON.stringify(x.body));
  const cd = x.headers['Content-Disposition'];
  assert.match(cd, /^attachment; filename="rack\.xlsx"; filename\*=UTF-8''/);
  const name = decodeURIComponent(cd.split("filename*=UTF-8''")[1]);
  assert.equal(name, 'rack-S-us-R_us_2층.xlsx');
  await okOp({ op: 'room.rename', id: W.us.room, name: 'R-us' });
});

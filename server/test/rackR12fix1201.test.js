// 랙 실장도 — 2026-12-01 12회차(11회차 확정분 수정의 반증 — 3축 · 결함마다 2관점) 수정의 회귀.
//   X12-1(높음 · 그 전부터): 원격 목록 합치기(서비스 태그 키)로 빠진 서버의 관리 FQDN 도 가림 재료 — `rack/material.js fleetAndMaterialServers`.
//   X12-2(낮음 · 그 전부터): 흡수(가림 색인) 뒤 · 원장 읽기 전에 끝난 쓰기 — 원장 쓰기 번호가 바뀌면 흡수부터 다시(`routes/api/rack.js stableRead`).
//   P12-1 · LW12-1 상대 위치 정렬 비용 · P12-2 겹친 시리얼 색인 점 질의 · LW12-2 위치 글의 면 · 'ht' 색인은 인벤토리 태그까지(관찰).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr12fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const AN = await import(`${S}/insights/analysisServers.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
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
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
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

test('준비', async () => {
  W.site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: W.site, name: 'R' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A', heightU: 42 } });
  W.rack = k.id; W.rev = k.rev;
});

// ── X12-1 ──
const WB = (id, host, tag) => ({ id, name: id, host, serviceTag: tag, vcenterId: 'vc-a' });
test('X12-1: 합치기로 빠진 원격 서버의 관리 FQDN 도 재료 — 자리표시 태그(같은 엣지 · 다른 엣지) · 같은 진짜 태그 다른 주소 · 순서 무관 · 조회 계정 둘 다 가림', async () => {
  for (const l of ['wb-two.mgmt.example node', 'none-two.mgmt.example node', 'real-fqdn.mgmt.example node', 'wb-one.mgmt.example node']) await addPlace(l);
  RI.setCollectorServers('e1', 'kr', [WB('wb1', 'wb-one.mgmt.example', 'To Be Filled By O.E.M.'), WB('wb2', 'wb-two.mgmt.example', 'To Be Filled By O.E.M.'), WB('nn1', 'none-one.mgmt.example', 'None')]);
  RI.setCollectorServers('e2', 'kr', [WB('nn2', 'none-two.mgmt.example', 'None')]);
  RI.setCollectorServers('e3', 'kr', [WB('rt1', '10.20.30.41', 'REALTAG7')]);
  RI.setCollectorServers('e4', 'kr', [WB('rt2', 'real-fqdn.mgmt.example', 'REALTAG7')]);
  // 목록 · 집계(서버 분석 · 연결)는 예전 그대로 합친다 — 재료만 넓힌다
  const fleetHosts = M.fleetServers().map((s) => s.host);
  assert.ok(!fleetHosts.includes('wb-two.mgmt.example') && !fleetHosts.includes('none-two.mgmt.example') && !fleetHosts.includes('real-fqdn.mgmt.example'), `전제(합친 목록): ${fleetHosts}`);
  const { all, mat } = M.fleetAndMaterialServers();
  assert.deepEqual(all.map((s) => s.host), fleetHosts, 'all = fleetServers()');
  const matHosts = new Set(mat.map((s) => s.host));
  for (const h of ['wb-one.mgmt.example', 'wb-two.mgmt.example', 'none-one.mgmt.example', 'none-two.mgmt.example', '10.20.30.41', 'real-fqdn.mgmt.example']) assert.ok(matHosts.has(h), h);
  restart();
  for (const u of [OP, OP_A]) {
    const r = await roomOf(u, W.room);
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const ls = labelsOf(r.body);
    assert.ok(!ls.some((l) => /wb-two|none-two|real-fqdn|wb-one/.test(l)), `${u.username}: ${ls}`);
    assert.equal(ls.filter((l) => l.includes('(주소 가림)')).length, 4, `${u.username}: ${ls}`);
  }
  // 기록 관리: 지금 서버의 주소를 '지울 후보' 로 보이지 않는다 · 지우기 차례도 '지금 값' 으로 건너뛴다
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(seen.statusCode, 200);
  assert.ok(!(seen.body.stale || []).some((r) => /wb-two|none-two|real-fqdn/.test(r.key)), JSON.stringify(seen.body.stale));
  const fr = await okOp({ op: 'mask.forget', items: [{ kind: 'h', key: 'wb-two.mgmt.example' }, { kind: 'h', key: 'real-fqdn.mgmt.example' }] });
  assert.equal(fr.removed, 0); assert.equal(fr.skippedCurrent, 2);
  // 순서를 뒤집어 올려도(이번에는 wb1 이 합치기에서 진다) 둘 다 가린다
  RI.setCollectorServers('e1', 'kr', [WB('wb2', 'wb-two.mgmt.example', 'To Be Filled By O.E.M.'), WB('wb1', 'wb-one.mgmt.example', 'To Be Filled By O.E.M.'), WB('nn1', 'none-one.mgmt.example', 'None')]);
  restart();
  assert.ok(!labelsOf((await roomOf(OP, W.room)).body).some((l) => /wb-two|wb-one/.test(l)));
});

test('X12-1: 가림 집계의 보내는 곳도 합치기로 빠진 서버까지 센다', async () => {
  restart();
  // 기록 상한을 넘지 않은 평소 상태 — 보내는 곳 목록은 기록에 들지 못한 값만 세므로, 기록을 비운 직후 집계 앞 흡수가 담는다 → 여기서는 재료 목록이 넓어졌는지를 함수로 본다
  const st = { hosts: new Set(), tags: new Set() };
  const src = await M.materialSources(M.fleetAndMaterialServers().mat, st, null);
  const e1 = src.find((x) => x.source === 'collector:e1');
  assert.equal(e1.valuesBy.h, 3, JSON.stringify(e1));   // wb-one · wb-two · none-one(합친 목록이면 wb 하나 · none 하나 = 2)
  const e4 = src.find((x) => x.source === 'collector:e4');
  assert.ok(e4 && e4.valuesBy.h === 1, JSON.stringify(src));
  // 13회차 M13-1 · M13-2: 여기 있던 '범위 관리자의 시리얼 칸 검사도 재료 목록(400)' 단언은 헛통과였고(앞 시험이 순서를 뒤집어 wb2 가 합친 목록에 남았다),
  //   그 배선(재료 목록으로 범위 판정)은 S7-1 오라클을 다시 열어 되돌렸다 — 범위 판정은 볼 수 있는 서버로(rackR13fix1201 'M13-1 재현')
});

test('X12-1: analysisServersWithRemote 는 그대로(= …AndDropped().servers) · 빠진 쪽 = 합치기에서 진 쪽 + 중앙과 id 가 같은 원격 서버', () => {
  registry.importServers([{ id: 'dupid', name: 'c', host: 'https://central-dup.mgmt.example', username: 'root', password: 'x', serviceTag: 'CENTRAL01', vcenterId: 'vc-a' }], 'merge');
  RI.setCollectorServers('e5', 'kr', [WB('dupid', 'edge-dup.mgmt.example', 'EDGEDUP01')]);
  const a = AN.analysisServersWithRemote({ query: {} });
  const b = AN.analysisServersWithRemoteAndDropped({ query: {} });
  assert.deepEqual(b.servers, a);
  const dropped = b.dropped.map((s) => s.host).sort();
  assert.deepEqual(dropped, ['edge-dup.mgmt.example', 'none-two.mgmt.example', 'real-fqdn.mgmt.example', 'wb-one.mgmt.example'].sort(), JSON.stringify(dropped));
  assert.ok(b.dropped.every((s) => s.remote && s.collectorId), '빠진 쪽도 같은 꼴(원격 표식 · 수집 서버)');
  assert.ok(M.fleetAndMaterialServers().mat.some((s) => s.host === 'edge-dup.mgmt.example'));
  RI.clearCollectorServers('e5');
});

// ── X12-2 ──
test('X12-2: 원장 쓰기 번호 — 원장 트랜잭션 COMMIT 마다 1 · 흡수 · 기록 지우기 · 실패한 쓰기는 세지 않는다', async () => {
  const n0 = R.ledgerWriteNo();
  await addPlace('cnt-1');
  assert.equal(R.ledgerWriteNo(), n0 + 1);
  await M.absorbFleet(null, { forceInv: true });
  await okOp({ op: 'mask.forget', items: [{ kind: 'h', key: 'never-seen.mgmt.example' }] });
  assert.equal(R.ledgerWriteNo(), n0 + 1, '흡수 · 기록 지우기는 원장 쓰기가 아니다');
  const bad = await op({ op: 'place.add', rackId: W.rack, rev: W.rev - 1, place: { face: 'full', uStart: 41, uSize: 1, kind: 'other', label: 'stale' } });
  assert.equal(bad.statusCode, 409);
  assert.equal(R.ledgerWriteNo(), n0 + 1, '실패한 쓰기(낡은 rev)는 세지 않는다');
  // 14회차 R14L-3: 바뀐 행이 없는 쓰기(같은 이름)는 세지 않는다 — 조회 계정의 다시 읽기 · 법인 시리얼 색인 다시 만들기를 일으키지 않게
  const same = await okOp({ op: 'room.rename', id: W.room, name: 'R' });
  assert.equal(same.unchanged, true, '전제: 같은 이름');
  assert.equal(R.ledgerWriteNo(), n0 + 1, '바뀐 것 없는 쓰기는 세지 않는다');
  await okOp({ op: 'room.rename', id: W.room, name: 'R-cnt' });
  assert.equal(R.ledgerWriteNo(), n0 + 2);
  await okOp({ op: 'room.rename', id: W.room, name: 'R' });
  assert.equal(R.ledgerWriteNo(), n0 + 3);
});

test('X12-2: 조회 계정 — 흡수 뒤 · 원장 읽기 전에 막 등록된 서버의 FQDN 을 이름에 넣은 쓰기가 끝나면 흡수부터 다시 해 가린다(전산실 · 목록 · 판 목록)', async () => {
  const yHost = `late-${crypto.randomBytes(3).toString('hex')}.mgmt.example`;
  const y2 = `late2-${crypto.randomBytes(3).toString('hex')}.mgmt.example`;
  const y3 = `late3-${crypto.randomBytes(3).toString('hex')}.mgmt.example`;
  const tries = [];
  try {
    // 전산실
    RT._setAfterViewerForTest(async (i) => {
      tries.push(i);
      if (i === 0) { RI.setCollectorServers('ey', 'kr', [WB('ly', yHost, 'LATETAG91')]); await addPlace(`n ${yHost} e`); }
    });
    const r = await roomOf(OP, W.room);
    assert.equal(r.statusCode, 200);
    assert.deepEqual(tries, [0, 1], '번호가 바뀌어 한 번 더 읽었다');
    const ls = labelsOf(r.body);
    assert.ok(ls.some((l) => /^n (?:\(주소 가림\)|masked-[0-9a-f]+) e$/.test(l)), JSON.stringify(ls));   // 가린 꼴(글 속 주소 · 통째 이름)
    assert.ok(!r.text.includes(yHost));
    // 목록(전산실 이름)
    tries.length = 0;
    RT._setAfterViewerForTest(async (i) => {
      tries.push(i);
      if (i === 0) { RI.setCollectorServers('ey2', 'kr', [WB('ly2', y2, 'LATETAG92')]); await okOp({ op: 'room.rename', id: W.room, name: `R ${y2}` }); }
    });
    const t = await call('GET /tools/rack', { user: OP_A });
    assert.equal(t.statusCode, 200);
    assert.deepEqual(tries, [0, 1]);
    assert.ok(!t.text.includes(y2), '목록에 원문이 없다');
    // 판 목록(작업 글)
    tries.length = 0;
    RT._setAfterViewerForTest(async (i) => {
      tries.push(i);
      if (i === 0) { RI.setCollectorServers('ey3', 'kr', [WB('ly3', y3, 'LATETAG93')]); await addPlace(`v ${y3} e`); }
    });
    const v = await call('GET /tools/rack/versions', { user: OP, query: { corp: 'kr' } });
    assert.equal(v.statusCode, 200);
    assert.deepEqual(tries, [0, 1]);
    assert.ok(!v.text.includes(y3), '판 목록에 원문이 없다');
  } finally { RT._setAfterViewerForTest(null); await okOp({ op: 'room.rename', id: W.room, name: 'R' }); }
});

test('X12-2 · K16-1: 쓰기가 이어지면 STABLE_TRIES 번 뒤 503(ledgerBusy · 일시 오류) · 관리자 판본은 흡수 뒤 · 읽기 앞의 쓰기로는 다시 읽지 않는다(관리자 표식은 읽기 바로 앞 — 가림 색인을 쓰지 않는다)', async () => {
  const tries = [];
  try {
    RT._setAfterViewerForTest(async (i) => { tries.push(i); await addPlace(`busy-${i}`); });
    const r = await roomOf(OP, W.room);
    assert.equal(r.statusCode, 503);
    assert.equal(r.body.code, 'ledgerBusy');
    assert.equal(tries.length, RT.STABLE_TRIES);
    tries.length = 0;
    const a = await roomOf(ADMIN, W.room);
    assert.equal(a.statusCode, 200);
    assert.deepEqual(tries, [0], '관리자는 읽기 앞의 쓰기로 다시 읽지 않는다(16회차 판도 — 읽는 도중의 쓰기만 다시 읽는다: rackR16fix1202 K16-1)');
  } finally { RT._setAfterViewerForTest(null); }
});

test('X12-2 배선: 조회 경로(목록 · 전산실 · 엑셀 · 판 목록 · 판 상세)는 모두 stableRead 로 — 라우트가 viewerOf 를 직접 부르지 않는다 · 엑셀은 잠금 안에서 읽는다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const reg = src.slice(src.indexOf('export function registerRack('));
  assert.equal(reg.split('viewerOf(').length - 1, 0, 'registerRack 안에서 viewerOf 직접 호출 없음');
  assert.equal(reg.split('stableRead(req').length - 1, 3, '목록 · 판 목록 · 판 상세');
  const room = src.slice(src.indexOf('async function roomView('), src.indexOf('async function roomReadOf('));
  // 21회차: 데모 표시도 같은 한 시점 읽기 안에서 — 48회차 R48L-2: 한 시점 확인은 읽기 단계(roomReadOf)만 덮고, 그 단계가 표시를 읽어 투영 뒤에 붙인다(applyDemoMarks)
  assert.ok(room.includes('const got = await stableRead(req, (v) => roomReadOf(req, roomId, corpId, v), [corpId]);'), room);
  assert.ok(src.slice(src.indexOf('async function roomReadOf('), src.indexOf('async function roomProjectOf(')).includes('const demo = await readDemoMarks(roomId, data);'), '데모 표시는 읽기 단계');
  assert.equal(src.split('readDemoMarks(').length - 1, 2, '정의 하나 · 읽기 단계 하나(라우트가 따로 읽지 않는다)');
  assert.equal(reg.split('readDemoMarks(').length - 1, 0, '21회차: 라우트가 데모 표시를 stableRead 밖에서 따로 읽지 않는다');
  const sr = src.slice(src.indexOf('async function stableRead('), src.indexOf('async function stableRead(') + 900);
  // 13회차 L13-1: 표식은 흡수 차례가 등록부를 읽기 바로 앞에서(v.ledger) · 없으면 차례를 기다리기 전(pre) · 읽은 법인만 비교
  //   16회차 K16-1: 관리자 판본도 비교한다 — 표식은 흡수 뒤 · 읽기 바로 앞(행동은 rackR16fix1202 K16-1 · rackR15fix1202 X15-1)
  assert.ok(sr.indexOf('R.ledgerMark()') < sr.indexOf('await viewerOf(req)'), '닫힌 쪽 표식은 흡수 앞에서');
  const mk = sr.indexOf('const mark = v.admin ? R.ledgerMark() : (v.ledger || pre);');
  assert.ok(mk > sr.indexOf('await viewerOf(req)') && mk < sr.indexOf('await read(v)'), '관리자 표식은 흡수 뒤 · 읽기 앞');
  assert.ok(sr.includes('if (!R.ledgerChanged(mark, corpIds)) return out;') && !sr.includes('v.admin ||'), '관리자도 다시 읽기 판정');
  // 64회차 R64S-1: 재료 읽기는 `censusMaterial`(흡수 하나의 순간)로 옮겼다 — 출처는 그 흡수의 재료 목록(got.mat)
  const census = src.slice(src.indexOf('async function censusMaterial('), src.indexOf('export function registerRack('));
  assert.ok(census.includes('const sources = await materialSources(got.mat, st, pause, sourcesFor);'), 'X12-1: 가림 집계 출처도 재료 목록(합치기로 빠진 서버까지)');
  const seenR = reg.slice(reg.indexOf("'/tools/rack/mask-seen'"), reg.indexOf("'/tools/rack/versions'"));
  // 41회차 R41L-1: '지금 값' 은 그 흡수가 재료 목록에서 모은 것 그대로(다시 모으면 조각으로 — 그것도 재료 목록) · 셈으로 보는 행동은 rackR41fix1208
  assert.ok(seenR.includes('materialSetsOf(got.material) || await currentMaterialSetsAsync(got.mat, createYielder(15))'), "X12-1: 기록 관리의 '지금 값' 도 재료 목록");
  const x = reg.slice(reg.indexOf("'/tools/rack/room/:id/xlsx'"));
  assert.ok(x.indexOf("acquireExport('rack-xlsx'") < x.indexOf('roomView(req'), '엑셀: 잠금 → 전산실 읽기');
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  assert.equal(db.split('return ledgerTx(db,').length - 1, 13, '원장 쓰기 트랜잭션 13곳(데이터센터 3 · 전산실 3 · 랙 종류 2 · 전산실 쓰기 · 되돌리기 · 데모 넣기 시작 · 데모 법인 — 2026-12-03 · 데모 받아들이기 — 20회차 2026-12-04)');
  assert.equal(db.split('const r = ledgerTx(db,').length - 1, 1, '데모 걷어 내기(demoPurge — 커밋 뒤 캐시를 비우려고 결과를 받는다)');
  assert.equal(db.split('return tx(db,').length - 1, 0, '원장 쓰기가 번호 없는 tx 로 남지 않았다');
});

// ── P12-1 · LW12-1 · S11-5 경계 ──
test('P12-1: smallestN = sort().slice(0, n)(무작위 3,000회) · 상대 정렬은 콜레이터 하나 · 상대 id 를 통째로 정렬하지 않는다', () => {
  let seed = 7; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  for (let round = 0; round < 3000; round += 1) {
    const set = new Set(); const m = rnd(60);
    for (let i = 0; i < m; i += 1) set.add(crypto.createHash('md5').update(String(rnd(500))).digest('hex').slice(0, 1 + rnd(8)));
    const n = rnd(25);
    assert.deepEqual(RT.smallestN(set, n), [...set].sort().slice(0, n));
  }
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const rv = src.slice(src.indexOf('async function roomReadOf('), src.indexOf('export { sheetNameOf'));   // 48회차: 읽기 · 투영 두 단계 모두
  assert.ok(!rv.includes('localeCompare'), '전산실 조회에 localeCompare 없음');
  assert.ok(rv.includes('.sort(DUP_ORDER.compare)') && rv.includes('shared.idsOf(p.id, SERIAL_DUP_SHOW)'));   // 15회차 X15-1: 상대 id 는 양보 앞(동기)
  assert.ok(!/\]\.sort\(\)\]/.test(rv) && !rv.includes('get(p.id)].sort()'), '상대 id 전부 정렬 없음');
  const seenRoute = src.slice(src.indexOf("'/tools/rack/mask-seen'"), src.indexOf("'/tools/rack/versions'"));
  // 43회차 R43L-2: 정렬은 조각 함수 `staleTop` 으로 옮겼다(라우트는 그것을 부른다) — 콜레이터 하나 규약은 그 함수에서 본다
  const stTop = src.slice(src.indexOf('async function staleTop('), src.indexOf('export { staleTop as _staleTopForTest }'));
  assert.ok(stTop.length > 0 && seenRoute.includes('await staleTop(rows, cur, MASK_FORGET_MAX'), '기록 관리가 staleTop 을 부른다(44회차 R44S-1b — 읽기 뒤 흡수 한 시점의 지금 값)');
  assert.ok(!seenRoute.includes('localeCompare') && !stTop.includes('localeCompare') && stTop.includes('KEY_ORDER.compare(a.key, b.key)'), '기록 관리 정렬도 콜레이터 하나');
  const coll = new Intl.Collator('ko', { numeric: true });
  const sample = ['S › R › A · U10 · x', 'S › R › A · U2 · x', 'S › R › A · U2 앞 반깊이 · x', 'S › R › B · U1 · y'];
  assert.deepEqual([...sample].sort(coll.compare), [...sample].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })));
});

test('S11-5 경계 · LW12-2: 상대가 정확히 20곳이면 serialDupMore 를 싣지 않는다 · 21곳이면 1 · 앞 · 뒤 같은 U 쌍둥이는 위치 글이 다르다', async () => {
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: W.rev, rack: { name: 'DUP', heightU: 42 } });
  W.rev = k.rev;
  const ids = [];
  for (let i = 0; i < 22; i += 1) {
    const p = await okOp({ op: 'place.add', rackId: k.id, rev: W.rev, place: { face: 'full', uStart: 1 + i, uSize: 1, kind: 'other', label: `d${i}`, serial: `DUPU${i}Q` } });
    W.rev = p.rev; ids.push(p.id);
  }
  const fr = await okOp({ op: 'place.add', rackId: k.id, rev: W.rev, place: { face: 'front', uStart: 30, uSize: 1, kind: 'other', label: 'twin', serial: 'TWINF1Q' } });
  W.rev = fr.rev;
  const rr = await okOp({ op: 'place.add', rackId: k.id, rev: W.rev, place: { face: 'rear', uStart: 30, uSize: 1, kind: 'other', label: 'twin', serial: 'TWINR1Q' } });
  W.rev = rr.rev;
  const db = await R.openRackDb();
  // 21대가 한 키(상대 20곳) → 남은 수 없음
  for (const id of ids.slice(0, 21)) db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('EDGE20', id);
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('TWIN30', fr.id);
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('TWIN30', rr.id);
  await R._resyncForTest();
  let v = (await roomOf(ADMIN, W.room)).body;
  for (const id of ids.slice(0, 21)) {
    const p = v.places.find((x) => x.id === id);
    assert.equal(p.serialDupWith.length, 20, id);
    assert.ok(!('serialDupMore' in p), `정확히 20곳: 남은 수 없음 — ${JSON.stringify(p.serialDupMore)}`);
  }
  const f = v.places.find((x) => x.id === fr.id); const r = v.places.find((x) => x.id === rr.id);
  assert.deepEqual(f.serialDupWith, ['S › R › DUP · U30 뒤(후면 전용) · twin']);
  assert.deepEqual(r.serialDupWith, ['S › R › DUP · U30 앞 반깊이 · twin']);
  // 22대 → 상대 21곳 → 20 + 1
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('EDGE20', ids[21]);
  await R._resyncForTest();
  v = (await roomOf(ADMIN, W.room)).body;
  for (const id of ids) assert.equal(v.places.find((x) => x.id === id).serialDupMore, 1, id);
  for (const id of ids) db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run(`UNIQ${id}`, id);
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('TWINF1Q', fr.id);
  db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('TWINR1Q', rr.id);
  await R._resyncForTest();
  W.dup = { rack: k.id, ids: [...ids, fr.id, rr.id] };
});

// ── P12-2 ──
test('P12-2: 겹친 시리얼 색인 — 한 번 훑기(점 질의 없음) = 원장 훑기(자기 점검) · 겹침 0 · 50 · 100% · 한 키를 모두가 나눔 · 주/추가 시리얼', async () => {
  const src = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  const body = src.slice(src.indexOf('export async function placedSerialIndex('), src.indexOf('export const WHERE_FACE'));
  assert.ok(!body.includes('WHERE id = ?'), '겹친 장비마다 점 질의 없음');
  assert.ok(body.includes('p.kind AS kind, p.serial AS serial FROM rack_place_key k'), '종류 · 시리얼을 같은 훑기에서');
  const db = await R.openRackDb();
  const ids = W.dup.ids;
  const setAll = (fn) => { ids.forEach((id, i) => { const [serial, extra] = fn(i); db.prepare('UPDATE rack_place SET serial = ?, extra_serials = ? WHERE id = ?').run(serial, JSON.stringify(extra), id); }); };
  const cases = {
    none: (i) => [`NOV${i}X`, []],
    half: (i) => [i % 4 < 2 ? `PAIR${i >> 1}Q` : `SOLO${i}Q`, []],
    all: (i) => [`PAIR${i >> 1}Q`, []],
    oneKey: () => ['N/A-SHARED', []],
    extra: (i) => [`MAIN${i}Q`, [`PAIR${i >> 1}Q`]],
    mixed: (i) => [i % 3 ? `MX${i % 5}Q` : `ＭＸ${i % 5}Ｑ`, i % 2 ? [`MX${(i + 1) % 5}Q`] : []],
  };
  for (const [name, fn] of Object.entries(cases)) {
    setAll(fn);
    await R._resyncForTest();
    const ix = await R.placedSerialIndex('kr');   // RACK_SELF_CHECK=1 — 원장 훑기와 다르면 던진다
    if (name === 'none') assert.equal(ids.filter((id) => ix.shared.has(id)).length, 0, name);
    else assert.ok(ids.some((id) => ix.shared.has(id)), name);
    if (name === 'oneKey') assert.equal(ix.shared.partners(ids[0]).total, ids.length - 1, name);
  }
  setAll((i) => [`UNIQZ${i}`, []]);
  await R._resyncForTest();
});

// ── 관찰: 'ht' 색인은 인벤토리 태그까지 ──
test("관찰: absorbFleet(index 'ht') 는 forceInv 를 빠뜨려도 인벤토리 태그까지 흡수한다(간격 안에서도)", async () => {
  restart();
  RI.setCollectorServers('ei', 'kr', [{ ...WB('inv1', 'inv-one.mgmt.example', 'REGTAG01'), inv: { system: { serviceTag: 'INVTAG01' } } }]);
  await M.absorbFleet(null, { forceInv: true });   // 간격 시작(지금 인벤토리 태그를 흡수)
  assert.ok((await R.maskState()).tags.has('INVTAG01') || (await R.maskState()).overTags.has('INVTAG01'));
  RI.setCollectorServers('ei', 'kr', [{ ...WB('inv1', 'inv-one.mgmt.example', 'REGTAG01'), inv: { system: { serviceTag: 'INVTAG02' } } }]);
  const out = {};
  await M.absorbFleet(null, { out, index: 'ht' });
  const st = await R.maskState();
  assert.ok(st.tags.has('INVTAG02') || st.overTags.has('INVTAG02'), "'ht' 가 인벤토리 태그를 흡수했다");
  assert.ok(out.ix, "'ht' 색인을 받았다");
  RI.clearCollectorServers('ei');
});

test('정리', () => {
  for (const c of ['e1', 'e2', 'e3', 'e4', 'ey', 'ey2', 'ey3']) RI.clearCollectorServers(c);
});

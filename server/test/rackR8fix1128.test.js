// 랙 실장도 — 2026-11-28 8회차(7회차 수정분 반증) 확정 결함 수정의 회귀.
//   N8-1 담지 못한 상태에서 같은 값을 다시 흡수해도 세대가 오르지 않고, 503 은 색인을 만들기 전에 · N8-2 태그 길이는 비교 키로 ·
//   N8-3 인벤토리 태그를 빼고 모은 흡수는 그 종류의 값을 버리지 않는다 · N8-4 담지 못한 수는 종류별 — 시리얼을 보는 판본은 태그 때문에 막지 않는다 ·
//   N8-5 범위 계정 목록의 법인 시리얼은 양보하며 읽는다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr8fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const T = await import(`${S}/rack/textMask.js`);
const { VALUE_SLICE } = await import(`${S}/util/timeSlice.js`);   // 56회차 R56L-1: 16개마다 양보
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
const ADMIN = U('admin', 'admin'); const OP_ALL = U('op', 'operator'); const OP_A = U('op-a', 'operator', ['vc-a']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const okOp = async (body) => { const r = await op(body); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const quiet = () => { const warns = []; const ow = console.warn; console.warn = (...a) => { warns.push(a.map(String).join(' ')); }; return { warns, restore: () => { console.warn = ow; } }; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const W = {};
const roomOf = (user) => call('GET /tools/rack/room/:id', { user, params: { id: W.room } });

test('준비', async () => {
  const s = await okOp({ op: 'site.add', corpId: 'kr', name: 'S' });
  W.room = (await okOp({ op: 'room.add', siteId: s.id, name: 'R' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A1', heightU: 42 } });
  W.rack = k.id; W.rev = k.rev;
});

test('N8-2: 원문은 64자를 넘어도 비교 키(구분자를 뺀 것)가 64자 안인 태그는 재료다 · 키가 64자를 넘는 태그만 뺀다', async () => {
  const tag = `${'XY12-'.repeat(12)}XY12Z`;              // 원문 65자 · 키 53자
  assert.equal(tag.length, 65); assert.equal(T.tagKeyLength(tag), 53);
  const longKey = 'Q'.repeat(65);
  RI.setCollectorServers('edgeT', 'kr', [{ id: 'et1', name: 'et1', host: 'https://idrac-et1.edge.example', serviceTag: tag, vcenterId: 'vc-a' }]);
  try {
    const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: `spare ${tag} unit` } });
    W.rev = p.rev;
    const label = (await roomOf(OP_A)).body.places.find((x) => x.id === p.id).label;
    assert.equal(label, 'spare ••• unit', '키가 64자 안인 긴 태그도 가린다(7회차 수정은 원문 길이로 잘라 원문으로 나갔다)');
    assert.ok((await R.maskState()).overTags.has(tag), '파일에는 64자까지 — 메모리 몫에');
    const before = (await R.maskSeenCounts()).overflow;
    await R.maskAbsorb([], [longKey]);
    assert.equal((await R.maskSeenCounts()).overflow, before, '키가 64자를 넘는 태그는 담지 않는다');
  } finally { RI.clearCollectorServers('edgeT'); }
});

test('N8-1 · N8-3 · N8-4: 담지 못한 상태 — 세대가 오르지 않는다 · 종류별로 센다 · 인벤토리를 빼고 모은 흡수는 버리지 않는다', async () => {
  // 태그 기록을 상한(20만)까지 채운다
  const db = await R.openRackDb();
  const have = (await R.maskSeenCounts()).tags;
  db.exec('BEGIN');
  const ins = db.prepare("INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES ('t', ?, 1)");
  for (let i = have; i < 200_000; i += 1) ins.run(`FILLT${String(i).padStart(6, '0')}`);
  db.exec('COMMIT');
  restart();
  // 엣지 셋이 서로 다른 태그 5만 5천 개(주소 없음 — 태그만 모자라게)
  const mk = (n, c) => Array.from({ length: n }, (_, i) => ({ id: `${c}${i}`, name: `${c}${i}`, serviceTag: `${c.toUpperCase()}T${String(i).padStart(6, '0')}`, vcenterId: 'vc-a' }));
  RI.setCollectorServers('tg1', 'kr', mk(20_000, 'tga')); RI.setCollectorServers('tg2', 'kr', mk(20_000, 'tgb')); RI.setCollectorServers('tg3', 'kr', mk(15_000, 'tgc'));
  const q = quiet();
  try {
    let r = await roomOf(OP_A);
    assert.equal(r.statusCode, 503, '태그를 가리는 판본은 태그가 모자라면 503');
    assert.match(r.body.reason, /상한/);
    r = await roomOf(OP_ALL);
    assert.equal(r.statusCode, 200, '시리얼을 보는 판본은 태그를 가리지 않으므로 태그가 모자라도 막지 않는다(N8-4)');
    const g0 = (await R.maskState()).gen;
    for (let i = 0; i < 3; i += 1) assert.equal((await roomOf(OP_A)).statusCode, 503);
    assert.equal((await R.maskState()).gen, g0, '담지 못한 상태에서 같은 값을 다시 흡수해도 세대가 오르지 않는다(N8-1 — 예전엔 요청마다 색인을 통째로 다시 만들었다)');
    const out = {};
    await R.maskAbsorb([], mk(20_000, 'tga').map((s) => s.serviceTag).concat(mk(20_000, 'tgb').map((s) => s.serviceTag), mk(15_000, 'tgc').map((s) => s.serviceTag)), { out });
    assert.deepEqual(out.shortBy, { h: 0, t: 5000 }); assert.equal(out.short, 5000);
    // N8-3: 그 종류의 지금 값 전부가 아닌 목록(인벤토리 태그를 빼고 모은 흡수)은 메모리 몫을 비우지 않는다
    const st = await R.maskState();
    assert.equal(st.overTags.size, 50_000);
    const keep = [...st.overTags][0];
    const out2 = {};
    await R.maskAbsorb([], ['PARTIAL01'], { out: out2, complete: { t: false } });
    assert.ok((await R.maskState()).overTags.has(keep), '목록에 없다고 지금 등록부에 없는 값이 아니다');
    assert.equal(out2.shortBy.t, 1);
    assert.equal((await R.maskState()).gen, g0, '바뀐 것이 없으면 세대도 그대로');
    // S8-2: 관리자 집계가 포화(담지 못한 수)와 재료를 많이 보내는 수집 서버를 보여 준다 — 값은 싣지 않는다
    M._resetAbsorbForTest();
    const c = await call('GET /tools/rack/mask-census', { user: ADMIN });
    assert.equal(c.statusCode, 200, JSON.stringify(c.body).slice(0, 200));
    assert.ok(c.body.material.short.t > 0 && c.body.material.short.h === 0, JSON.stringify(c.body.material.short));
    const src = Object.fromEntries(c.body.material.sources.map((x) => [x.source, x.values]));
    assert.ok(src['collector:tg1'] > 0 && src['collector:tg2'] > 0 && src['collector:tg3'] > 0, JSON.stringify(c.body.material.sources));
    assert.equal(c.body.material.overMax, 50_000);
    assert.ok(!JSON.stringify(c.body.material).includes('TGAT'), '재료 값은 싣지 않는다');
  } finally { q.restore(); for (const c of ['tg1', 'tg2', 'tg3']) RI.clearCollectorServers(c); }
  // 고장이 끝나면(엣지 목록이 비면) 다시 열린다 — 기록을 정리해 다음 시험에 넘긴다
  assert.equal((await roomOf(OP_A)).statusCode, 200);
  (await R.openRackDb()).exec("DELETE FROM rack_mask_seen WHERE key LIKE 'FILLT%'");
  restart();
});

const matSrc0 = () => fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8');
test('N8-1 · N8-5 배선: 503 판정은 색인 빌드보다 먼저 · 범위 계정의 법인 시리얼은 양보하며 읽는다', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8');
  const v = src.slice(src.indexOf('async function viewerOf('), src.indexOf('function linkView('));
  const iShort = v.indexOf('if (out.shortBy.h || (!showSerial && out.shortBy.t))');
  const iIx = v.indexOf('ix = await out.ix;');   // 11회차: 색인은 흡수 차례 안에서 베낀 값(out.ix)
  assert.ok(iShort > 0 && iIx > 0 && iShort < iIx, '담지 못함 판정이 색인을 받기보다 앞에 있어야 한다');
  // 13회차 L13-1: 법인 시리얼 색인은 법인마다 원장 표로 캐시(`corpSerialIndex`) — 만들 때는 양보하며 읽는다(그 안에서 corpSerials · corpTagIndexOfAsync 에 pause)
  // 14회차 R14L-2: 이 요청이 읽는 법인(keep)은 캐시 상한에서 버리지 않는다
  // 19회차 반증 S19-2: 전 법인 원장 시리얼을 합친 한 벌(`ledgerSerialIndex` — 법인 색인은 그 안에서 `corpSerialIndex` 로 꺼낸다) · 원장 법인 전부를 keep 에
  assert.ok(v.includes('ledgerSerialIndex(ids, { labelOf: (id) => (mark ? R.ledgerCorpLabel(id, mark) : null), pause, keep })') && v.includes("for (const id of ids) keep.add(String(id || ''));") && v.includes('if (!allIdx) {'), '범위 계정 목록도 양보하며 읽는다(캐시 · 흡수 표식의 표 · 이 요청 법인 고정 · 요청 안에서 한 번)');
  const ls = matSrc0().slice(matSrc0().indexOf('export async function ledgerSerialIndex('), matSrc0().indexOf('export function _corpIdxStateForTest('));
  assert.ok(ls.includes('await corpSerialIndexL(ids[i], { label: want[i], pause, keep })') && ls.includes('mergeTagIndexes(parts, pause)'), '합친 색인도 법인 색인은 캐시로 꺼내고 합치기는 양보하며');
  const matSrc = fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8');
  const cs = matSrc.slice(matSrc.indexOf('async function corpSerialIndexL('), matSrc.indexOf('export function _corpIdxStateForTest('));
  assert.ok(cs.includes('await R.corpSerials(c, { pause })') && cs.includes('await corpTagIndexOfAsync(serials, pause)'), '캐시를 채울 때 양보하며 읽는다');
  const mat = fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8');
  // 20회차: 목록 재료를 다 읽지 못한 흡수(`partial`)는 어느 종류도 '지금 값 전부' 가 아니다
  assert.ok(mat.includes('const complete = { h: !partial, t: inv && !partial };') && mat.includes('R.maskAbsorb(m.hosts, m.tags, { out: res, complete, alive })') && mat.includes('const partial = !!materialGapOf(gaps);'), '인벤토리 태그를 모은 흡수만 태그 목록이 지금 값 전부 · 재료를 다 읽은 흡수만');
  // 차례 안의 색인 베끼기도 담지 못했으면 하지 않는다(N8-1 — 503 을 낼 요청이 색인을 만들게 하지 않는다)
  const run = mat.slice(mat.indexOf('async function runAbsorb('), mat.indexOf('export function currentMaterialSets('));
  assert.ok(run.indexOf("res.shortBy.h === 0 && (want.has('h')") > 0 && run.indexOf("res.shortBy.h === 0 && (want.has('h')") < run.indexOf('ix = indexOfState(await R.maskState());'));
});

test('S8-5: 엣지가 보낸 수집 시각이 시각으로 읽히지 않는 글이면 보관하지 않는다(null) · 조회 계정 연결 정보도 null', async () => {
  RI.setCollectorServers('edgeC', 'kr', [{ id: 'ec1', name: 'ec1', host: 'https://idrac-ec1.edge.example', serviceTag: 'ECSRV001', vcenterId: 'vc-a',
    inv: { system: { serviceTag: 'ECSRV001', model: 'R650', powerState: 'On' }, collectedAt: 'leak 10.77.66.55 unreg-secret.corp.example' } }]);
  try {
    assert.equal(RI.findRemoteServer('ec1')?.inv?.collectedAt, null, '입구에서 버린다');
    const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 21, uSize: 1, kind: 'server', label: 'ec', serial: 'ECSRV001' } });
    W.rev = p.rev;
    for (const user of [OP_ALL, OP_A]) {
      const link = (await roomOf(user)).body.places.find((x) => x.id === p.id).link;
      assert.equal(link.collectedAt, null, user.username);
      assert.ok(!JSON.stringify(link).includes('10.77.66.55'));
    }
  } finally { RI.clearCollectorServers('edgeC'); }
  // 시각으로 읽히는 값(수 · ISO)은 수(epoch ms)로
  RI.setCollectorServers('edgeC2', 'kr', [{ id: 'ec2', name: 'ec2', serviceTag: 'ECSRV002', vcenterId: 'vc-a', inv: { collectedAt: 1764000000000 } },
    { id: 'ec3', name: 'ec3', serviceTag: 'ECSRV003', vcenterId: 'vc-a', inv: { collectedAt: '2025-11-24T15:00:00Z' } }]);
  try {
    assert.equal(RI.findRemoteServer('ec2')?.inv?.collectedAt, 1764000000000);
    assert.equal(RI.findRemoteServer('ec3')?.inv?.collectedAt, Date.parse('2025-11-24T15:00:00Z'), 'ISO 는 수로(9회차 F8 — 글자로 두면 랙 연결 정보가 Number() 로 못 읽었다)');
  } finally { RI.clearCollectorServers('edgeC2'); }
});

test('S8-4 · T2: 세대 색인의 주소 조각 빌드는 양보 두 자리(변형 고리 · 찾기 색인) 모두 — 수를 정확히 · 결과는 동기 판과 같다', async () => {
  // 9회차 T2: 'n ≥ 5' 는 두 자리 중 한쪽만 있어도 통과했다(변형 고리 양보를 뺀 변이 n=14 · 색인을 동기로 만든 변이 n=5 생존) — 자리마다 센다.
  const hosts = Array.from({ length: 3000 }, (_, i) => `https://bmc-${i}.mgmt.example${i % 7 ? '' : '/ui'}`);
  let n = 0;
  const a = await M.hostIndexOfAsync(hosts, async () => { n += 1; });
  const b = M.hostIndexOf(hosts);
  assert.deepEqual([...a.addrSet].sort(), [...b.addrSet].sort());
  assert.deepEqual([...a.hostIdx.set].sort(), [...b.hostIdx.set].sort());
  assert.deepEqual(a.hostIdx.lens, b.hostIdx.lens);
  const { hostVariants } = await import(`${S}/auth/addressMask.js`);
  let nIdx = 0;
  await T.needleIndexOfAsync(hosts.flatMap((h) => hostVariants(h)), M.HOST_NEEDLE, async () => { nIdx += 1; });
  const nLoop = Math.floor(hosts.length / (VALUE_SLICE + 1));   // 56회차 전에는 512
  assert.ok(nLoop > 0 && nIdx > 0, `두 자리 모두 양보할 만큼의 입력(고리 ${nLoop} · 색인 ${nIdx})`);
  assert.equal(n, nLoop + nIdx, `양보 ${n}번 = 변형 고리 ${nLoop} + 찾기 색인 ${nIdx}`);
});

test('P9-1 · S9-1 배선: 범위 관리자의 시리얼 칸 검사는 색인을 만들지 않는다 · 쓰기 하나에 등록부 읽기 한 번', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8');
  const run = src.slice(src.indexOf('async function runOp('), src.indexOf('export const CENSUS_SAMPLE_MAX'));
  assert.ok(run.length > 1000 && run.includes("case 'place.add'"), '전제: runOp 본문을 잘랐다');
  // 13회차 M13-1(12회차 X12-1 을 되돌림): 범위 판정은 **볼 수 있는 서버**(합친 목록을 범위로) — 재료 목록(빠진 서버의 빌린 귀속)으로 판정하면 S7-1 오라클이 다시 열렸다.
  //   흡수가 읽은 목록(head.all)을 나눠 쓰고 흡수가 실패했을 때만 직접 읽는다.
  // 14회차 M14-3: 그 관리자가 /idrac 에서 보는 OME 연결 주소도 더한다(서버 분석 목록은 OME 를 뺀다)
  assert.ok(run.includes('hit = await scopedSerialHostHit(sers, scopeIdracServers(req, omes.length ? fleetNow().concat(omes) : fleetNow()).servers, ap);'), '범위 판정은 집합 판(scopedSerialHostHit)');
  assert.ok(run.includes("const omes = loadIdracRegistry().filter((s) => s?.type === 'ome');"), 'OME 는 등록부에서(같은 범위 절단)');
  assert.ok(!/hostIndexOf(Async)?\(/.test(src), '라우트는 쓰기마다 찾기 색인을 만들지 않는다');
  assert.equal(run.split('fleetServers(req.user)').length - 1, 1, '쓰기 하나에 등록부 읽기 한 번(fleetNow 가 흡수 결과를 나눠 쓴다)');
  assert.ok(run.includes('head.all ??= fleetServers(req.user)'), '흡수가 읽은 목록을 먼저 쓴다');
  assert.ok(!run.includes('fleetAndMaterialServers('), '쓰기의 입력 판정은 재료 목록을 읽지 않는다(M13-1)');
});

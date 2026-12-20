// 랙 실장도 — 2026-12-08 23회차(전체 디버깅 5회차 — 반증 3축) 서버 쪽 확정분 수정의 회귀.
//   R23S-1 떠 있는 열쇠(`floating` — 22회차 R22S-1)를 합치기 **전** 사본마다 모아, 같은 서버를 법인 있는 사본과 법인 없는 사본이 함께 올리면
//          (같은 엣지를 수집 서버 두 항목이 끌어오는 'nj' · 'NJ' 꼴) 합치기가 이미 법인 있는 사본을 남겨 받지 못한 엣지가 무엇을 올려도 답이 바뀌지 않는
//          법인까지 '못 읽음' 으로 묶었다 — 합친 뒤 **남은 사본**이 법인 없을 때만.
//   R23L-1 매칭된 엣지를 받지 못하는 동안 공백 계산이 원격 서버 전부를 한 번 더 베꼈고(같은 읽기의 합친 목록을 쓰지 않음) · 전산실 조회가 공백마다 법인 서버 키를 다시 냈다.
//   R23S-2 장비 상태(health)를 일반 객체로 찾아 엣지가 올린 '__proto__' · 'constructor' 가 객체 · 함수를 돌려줬다(관리자 '{}' · 칸 사라짐 · 조회 계정 '[object Object]').
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr23fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const CF = (n) => path.join(tmp, n);
// E1 = us 에 매칭(아직 받지 못함) · NJ1 = 이름 맞춤으로 jp · NJ2 = 같은 엣지를 끌어오는 다른 항목(법인 없음)
const E1 = { id: 'c-e1', name: 'edge-1', url: 'https://edge1.example:8443', token: 'tok', datacenter: '', datacenterId: 'us' };
const NJ1 = { id: 'c-nj1', name: 'nj-a', url: 'https://nj.example:8443', token: 'tok', datacenter: 'jp', datacenterId: '' };
const NJ2 = { id: 'c-nj2', name: 'nj-b', url: 'https://NJ.example:8443', token: 'tok', datacenter: 'zzz-nomatch', datacenterId: '' };
fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: [E1, NJ1, NJ2] }));

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const AS = await import(`${S}/insights/analysisServers.js`);
const P = await import(`${S}/rack/project.js`);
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
const OP_C = U('op-c', 'operator', ['vc-c']);   // jp 만 보는 조회 계정
const VCS = ['a', 'b', 'c'].map((x) => ({ id: `vc-${x}`, name: x, status: 'ok' }));
const bumpSnap = () => { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + Math.random(), vcenters: VCS, hosts: [], vms: [] }; };
bumpSnap();
setDataSource('live');
for (const [c, v] of [['kr', 'a'], ['us', 'b'], ['jp', 'c']]) { dc.addDatacenter({ id: c, name: c.toUpperCase() }); dc.setVcenterDatacenter(`vc-${v}`, c); }
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const roomOf = (user, id) => call('GET /tools/rack/room/:id', { user, params: { id } });
const push = (c, srv) => RI.setCollectorServers(c.id, '', RI.sanitizeRemoteServers(srv).servers);
const JPLIST = [
  { id: 'n-1', name: 'jp-srv-1', host: 'idrac-jp1.nj.example', serviceTag: 'JPX0001', vcenterId: 'vc-c', inv: { system: { serviceTag: 'JPX0001', health: '__proto__', model: 'R650' } } },
  { id: 'n-2', name: 'jp-srv-2', host: 'idrac-jp2.nj.example', serviceTag: 'JPX0002', vcenterId: 'vc-c', inv: { system: { serviceTag: 'JPX0002', health: 'constructor', model: 'R650' } } },
];
const W = {};
const view = async (u) => {
  const r = await roomOf(u, W.room);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  const b = r.body;
  return { unread: b.registryUnreadable === true, places: b.places.map((p) => p.linkState), unplacedTotal: b.unplacedTotal, health: b.places.map((p) => p.link?.health) };
};
const pendingGap = () => M.fleetSourceGaps().find((x) => x.code === 'remotePending');

test('준비 — jp 전산실에 JPX0001 · JPX0002 · 같은 엣지를 두 항목이 끌어옴(법인 없는 항목이 먼저) · us 매칭 엣지는 받지 못함', async () => {
  assert.equal(isMockMode(), false, '전제: 실서비스');
  push(NJ2, JPLIST); push(NJ1, JPLIST);
  bumpSnap();
  const site = (await okOp({ op: 'site.add', corpId: 'jp', name: 'S-jp' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: site, name: 'R-jp' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A-jp', heightU: 42 } });
  const p1 = await okOp({ op: 'place.add', rackId: k.id, rev: k.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'server', label: 'jp-1', serial: 'JPX0001' } });
  await okOp({ op: 'place.add', rackId: k.id, rev: p1.rev, place: { face: 'full', uStart: 2, uSize: 1, kind: 'server', label: 'jp-2', serial: 'JPX0002' } });
  // 전제: 합치기는 법인 있는 jp 사본(이름 맞춤)을 남긴다
  assert.deepEqual(AS.remoteServersResolved().map((s) => [s.serviceTag, s.datacenterId]), [['JPX0001', 'jp'], ['JPX0002', 'jp']]);
});

test('R23S-1: 합친 뒤 남은 사본에 법인이 있으면 떠 있는 열쇠가 아니다 — jp 는 받지 못한 us 엣지와 무관하게 단정한다', async () => {
  const g = pendingGap();
  assert.deepEqual(g.corps, ['us']);
  assert.equal(g.floating, undefined, `합치기에서 바뀔 수 없는 서버는 싣지 않는다 — ${JSON.stringify([...(g.floating || [])])}`);
  for (const u of [ADMIN, OP_C]) {
    const v = await view(u);
    assert.equal(v.unread, false, `${u.username}: 받지 못한 us 엣지가 무엇을 올려도 jp 답은 같다`);
    assert.deepEqual(v.places, ['linked', 'linked'], u.username);
  }
  // 받은 뒤(같은 서버를 올리는 가장 나쁜 경우)에도 답이 같다 — 받기 전 단정이 옳았다
  push(E1, JPLIST.map((s) => ({ ...s, id: `e1-${s.id}`, host: s.host.replace('nj.', 'e1.') })));
  bumpSnap();
  assert.deepEqual(AS.remoteServersResolved().filter((s) => s.serviceTag.startsWith('JPX')).map((s) => s.datacenterId), ['jp', 'jp'], '남은 jp 사본은 바뀌지 않는다');
  assert.deepEqual((await view(ADMIN)).places, ['linked', 'linked']);
  RI.clearCollectorServers(E1.id); bumpSnap();
});

test('R23S-1: 순서가 반대여도(법인 있는 항목이 먼저) 같다 · 법인 없는 항목만 올리면 떠 있는 열쇠(22회차 R22S-1 그대로)', async () => {
  RI.clearCollectorServers(NJ1.id); RI.clearCollectorServers(NJ2.id);
  push(NJ1, JPLIST); push(NJ2, JPLIST); bumpSnap();
  assert.equal(pendingGap().floating, undefined);
  RI.clearCollectorServers(NJ1.id); bumpSnap();
  // NJ1 이 아직 받지 못한 끌어오기 대상이 되지 않게 빈 목록으로 받은 것으로 둔다
  push(NJ1, []); bumpSnap();
  const g = pendingGap();
  assert.ok(g.floating instanceof Set && g.floating.has('jpx0001') && g.floating.has('jpx0002'), `법인 없는 사본만 남으면 싣는다 — ${JSON.stringify([...(g.floating || [])])}`);
  for (const u of [ADMIN, OP_C]) assert.equal((await view(u)).unread, true, `${u.username}: 그 서버가 든 jp 는 못 읽음`);
  RI.clearCollectorServers(NJ2.id); RI.clearCollectorServers(NJ1.id);
  push(NJ2, JPLIST); push(NJ1, JPLIST); bumpSnap();
});

test('R23L-1: 공백은 같은 읽기의 합친 목록(resolvedRemote)으로 판정한다 — 다시 풀어 베끼지 않는다', () => {
  const fm = M.fleetAndMaterialServers();
  assert.ok(Array.isArray(fm.resolvedRemote), '등록부 읽기가 합친 원격 목록을 함께 돌려준다');
  assert.deepEqual(fm.resolvedRemote.map((s) => [s.serviceTag, s.datacenterId]), AS.remoteServersResolved().map((s) => [s.serviceTag, s.datacenterId]), '목록을 만드는 해석 · 합치기와 같은 값');
  // 넘긴 목록을 그대로 쓴다(여기서 다시 읽으면 이 가짜 목록과 다른 답이 나온다)
  const fake = { resolvedRemote: [{ serviceTag: 'ZZ-FAKE-1', datacenterId: '' }, { serviceTag: 'ZZ-FAKE-2', datacenterId: 'jp' }] };
  const g = M.fleetSourceGaps(fake).find((x) => x.code === 'remotePending');
  assert.deepEqual([...g.floating], ['zz-fake-1']);
  assert.equal(M.fleetSourceGaps({ resolvedRemote: [] }).find((x) => x.code === 'remotePending').floating, undefined);
  // 넘기지 않으면 여기서 푼다(같은 판정)
  assert.equal(M.fleetSourceGaps().find((x) => x.code === 'remotePending').floating, undefined);
});

test('R23L-1: gapAppliesTo — 키 집합 · 필요할 때 한 번 만드는 함수 · remoteKeysOf', () => {
  const g = { code: 'remotePending', material: true, corps: ['us'], floating: new Set(['dual001', 'jpx0009']) };
  let made = 0;
  const lazy = () => { made += 1; return new Set(['dual001']); };
  assert.equal(M.gapAppliesTo(g, 'us', lazy), true);
  assert.equal(made, 0, '법인이 corps 에 있으면 키를 만들지 않는다');
  assert.equal(M.gapAppliesTo({ ...g, floating: new Set() }, 'kr', lazy), false);
  assert.equal(made, 0, '떠 있는 열쇠가 없으면 키를 만들지 않는다');
  assert.equal(M.gapAppliesTo(g, 'kr', lazy), true);
  assert.equal(made, 1, '필요할 때 한 번 만든다');
  assert.equal(M.gapAppliesTo(g, 'kr', () => new Set(['other'])), false, '함수가 준 키 집합과 겹치지 않으면 닿지 않는다(모름으로 보지 않는다)');
  assert.equal(M.gapAppliesTo(g, 'kr', new Set(['other'])), false);
  assert.equal(M.gapAppliesTo(g, 'kr', new Set(['a', 'b', 'c', 'jpx0009'])), true, '어느 쪽 집합이 크든');
  assert.deepEqual([...M.remoteKeysOf([{ remote: true, serviceTag: ' Dual001 ' }, { remote: false, serviceTag: 'SVC0001' }, { remote: true, serviceTag: '', id: '' }, null])], ['dual001'], '원격 서버만 · 빈 키 없음');
  // 배열(22회차 꼴)도 그대로 받는다
  assert.equal(M.gapAppliesTo(g, 'kr', [{ remote: true, serviceTag: 'DUAL001' }]), true);
  assert.equal(M.gapAppliesTo(g, 'kr'), true, '모르면 닿는다');
});

test('R23L-1: 배선 — 흡수 · 기록 지우기는 그 읽기를 넘기고 전산실 조회는 키 집합을 한 번만', () => {
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.equal((mat.match(/fleetSourceGaps\(fm\)/g) || []).length, 2, '흡수(runAbsorb) · 기록 지우기(forgetMaterial)');
  assert.doesNotMatch(mat, /fleetSourceGaps\(\)/, '같은 모듈 안에서 읽기를 넘기지 않는 호출이 없다');
  const rt = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const body = rt.slice(rt.indexOf('async function roomReadOf('), rt.indexOf('\n}\n', rt.indexOf('async function roomReadOf(')));   // 48회차 R48L-2: 읽기 단계
  assert.match(body, /const remoteKeys = \(\) => \(rk \?\?= remoteKeysOf\(list\.map\(\(r\) => r\.s\)\)\);/);
  assert.match(body, /gapAppliesTo\(g, corpId, remoteKeys\)/);
  assert.doesNotMatch(body, /gapAppliesTo\(g, corpId, list\.map/);
  // 관리자 예비 경로(흡수가 실패해 따로 읽을 때)도 목록과 공백을 같은 읽기 하나로 — 다시 푸는 호출은 전산실 조회의 방어용 하나뿐
  assert.match(rt, /if \(all == null\) \{ const fm = fleetAndMaterialServers\(\); all = fm\.all; gaps = fleetSourceGaps\(fm\); \}/);
  assert.equal((rt.match(/fleetSourceGaps\(\)/g) || []).length, 1, '전산실 조회의 v.gaps 예비 하나');
});

test('R23S-2: 장비 상태 — 엣지가 올린 프로토타입 이름은 unknown(관리자 · 조회 계정) · 아는 값은 그대로', async () => {
  for (const u of [ADMIN, OP_C]) {
    const v = await view(u);
    assert.deepEqual(v.health, ['unknown', 'unknown'], `${u.username}: ${JSON.stringify(v.health)}`);
  }
  RI.clearCollectorServers(NJ1.id); RI.clearCollectorServers(NJ2.id);
  const vals = ['toString', 'hasOwnProperty', 'valueOf', 'Warning', 'OK', 'CRITICAL', '', 'weird'];
  const list = vals.map((h, i) => ({ id: `h-${i}`, name: `h-${i}`, host: `idrac-h${i}.nj.example`, serviceTag: `HLT000${i}`, vcenterId: 'vc-c', inv: { system: { serviceTag: `HLT000${i}`, health: h, model: 'R650' } } }));
  push(NJ1, list); push(NJ2, []); bumpSnap();
  // 그 서버를 놓는다(한 대씩 — 앞 두 줄은 이미 있다)
  const t = await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } });
  let rev = t.body.room.rev; const rackId = t.body.racks[0].id;
  for (let i = 0; i < vals.length; i++) {
    const r = await okOp({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 3 + i, uSize: 1, kind: 'server', label: `h-${i}`, serial: `HLT000${i}` } });
    rev = r.rev;
  }
  for (const u of [ADMIN, OP_C]) {
    const b = (await roomOf(u, W.room)).body;
    const got = Object.fromEntries(b.places.filter((p) => /^h-\d$/.test(p.label)).map((p) => [p.label, p.link?.health]));
    assert.deepEqual(got, { 'h-0': 'unknown', 'h-1': 'unknown', 'h-2': 'unknown', 'h-3': 'warn', 'h-4': 'ok', 'h-5': 'crit', 'h-6': '', 'h-7': 'unknown' }, u.username);
  }
  // 조회 계정 투영도 열거값만(라우트를 거치지 않은 값이 와도)
  const v = { text: (x) => x };
  for (const [inp, want] of [['__proto__', 'unknown'], ['[object Object]', 'unknown'], ['warn', 'warn'], ['', ''], ['unknown', 'unknown']]) {
    assert.equal(P.projectLink({ serverToken: 't', model: '', powerState: '', health: inp, remote: true, collectedAt: null, parts: null, hw: null }, v).health, want, inp);
  }
});

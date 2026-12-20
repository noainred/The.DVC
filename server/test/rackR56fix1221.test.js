// 랙 실장도 — 2026-12-21 56회차(55회차 수정분 반증) 수정의 서버 몫. 화면 몫은 web/src/views/tools/rackViewR56fix1221.
//   R56S-1(S 재현 · 11-26 부터): 짧은(2자) 등록 주소가 이름 칸(name)에서는 가려지고 글 칸(줄 · 용도 · 모델 · 이력 · 판)에서는 원문 — 집계는 주소로 셌다 →
//     칸 값 통째가 낱말 하나면 글 칸도 이름 칸과 같은 통째 판정(글 속 3자 미만 주소는 [m20] 그대로).
//   R56S-2(S 재현 · 51회차 허용 목록부터): 허용 목록 밖 문자 체계가 든 등록 주소 — 눈이 공백으로 바꾼 바늘이 숫자 든 글에서 걸리지 않았고(낱말마다 찾기)
//     퓨니코드 꼴(URL 이 실제로 읽는 이름)이 재료에 없었다 → 안 가린 낱말 구간 통째로 찾기 · `material.js hostsOfServer`.
//   R56L-1(L 재현 · 55 고침 ①의 나머지): 값 하나의 비용이 길이에 비례하는 고리가 1,024 · 512개마다 양보 → 16개마다(`util/timeSlice.js VALUE_SLICE`).
//   R56L-2(L 재현 · 6회차 id 갈래부터): 주소 재료의 id 갈래에 자리표시 관문이 없었다('1-2:443' · 'none.' · 'unknown:0' 이 바늘) → host 갈래와 같은 관문.
//   R56L-3(L 재현 · 55 고침 ②가 만듦): 소문자 · 접기의 조각 잇기가 교대 꼴에서 55회차 전 판보다 1.4~2배 느렸다 → 단위 표 + `util/sameLenText.js`(꼬리는 미리 만든 배열에 칸 번호로 ·
//   머리는 잘라 `join` — 결과 같음 · 평평함). `push` 로 쌓던 첫 고침은 실행 이력에 따라 같은 꼴이 1.5~2배였다(메인 재현 — 아래 속도 시험은 다른 시험 없이 돌 때 그 상태).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr56fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
const A = await import(`${S}/rack/altIp.js`);
const M = await import(`${S}/rack/material.js`);
const RN = await import(`${S}/util/ruleName.js`);
const T = await import(`${S}/rack/textMask.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const TS = await import(`${S}/util/timeSlice.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, on() {}, socket: { on() {}, destroyed: false } };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = [], extra = {}) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] }, ...extra });
const ADMIN = U('admin', 'admin'); const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ALL = U('op', 'operator'); const GUEST = U('guest', 'admin', [], { demoGuest: true });
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
// 2자 등록 주소 둘(숫자 없음 · 숫자 듦) · 허용 목록 밖 문자 체계(태국)가 든 주소 둘 · 한글 IDN(대조군)
registry.importServers([
  { id: 'n2', name: 'srv-n2', host: 'https://idrac-n2.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVN0002', vcenterId: 'vc-a' },
  { id: 'db', name: 'srv-db', host: 'db', username: 'root', password: 'x', serviceTag: 'SVDB001', vcenterId: 'vc-a' },
  { id: 'k7', name: 'srv-k7', host: 'k7', username: 'root', password: 'x', serviceTag: 'SVK7001', vcenterId: 'vc-a' },
  { id: 'th', name: 'srv-th', host: 'https://idrac-ab.\u0e44\u0e17\u0e22.example', username: 'root', password: 'x', serviceTag: 'SVTH001', vcenterId: 'vc-a' },
  { id: 'th2', name: 'srv-th2', host: 'https://idrac-01.\u0e01\u0e23\u0e38\u0e07\u0e40\u0e17\u0e1e.corp.example', username: 'root', password: 'x', serviceTag: 'SVTH002', vcenterId: 'vc-a' },
  { id: 'ko', name: 'srv-ko', host: 'https://\uad00\ub9ac-07.\uc608\uc2dc.example', username: 'root', password: 'x', serviceTag: 'SVKO001', vcenterId: 'vc-a' },
]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const room = async (id, user = ADMIN) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;

let rid; let rackId; let rev; let u = 20;
const add = async (label) => {
  const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: `t${u}` } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  (await R.openRackDb()).prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(label, p.body.id);   // 정리를 거치지 않은 옛 행 꼴 그대로
  return p.body.id;
};
const census = async () => (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
const hitsOf = (c) => { const by = new Map(); for (const x of c.samples) by.set(x.text, [...(by.get(x.text) || []), ...x.hits]); return by; };


const ACC = [OP_ALL, OP_A, GUEST];
/** 같은 전산실에 새 랙(높이 60) — 장비 자리를 1U 부터 다시 센다. */
const newRack = async (name) => { const k = await op({ op: 'rack.add', roomId: rid, rev, rack: { name, heightU: 60 } }); assert.equal(k.statusCode, 200, JSON.stringify(k.body)); rackId = k.body.id; rev = k.body.rev; u = 1; };
const tok = /^masked-[0-9a-f]{12}$/;

test('R56S-1: 짧은(2자) 등록 주소 — 칸 값 통째면 모든 칸(이름 · 줄 · 용도 · 모델)이 같이 가린다 · 집계는 받는 글로 · 글 속 낱말은 그대로([m20])', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'db', row: 'db', role: 'k7', heightU: 60 } }); rackId = k.body.id; rev = k.body.rev;
  const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'db', model: 'db' } }); rev = p.body.rev;
  const q = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 2, uSize: 1, kind: 'other', label: 'db rack spare', model: ' db ' } }); rev = q.body.rev;
  for (const user of ACC) {
    const r = await room(rid, user);
    const rk = r.racks.find((x) => x.id === rackId);
    assert.match(rk.name, /^masked-[0-9a-f]{12} \(이름 가림\)$/, user.username);
    assert.match(rk.row, tok, user.username); assert.match(rk.role, tok, user.username);
    assert.equal(rk.row, rk.name.split(' ')[0]);   // 같은 주소는 어느 칸에서나 같은 토큰
    const a = r.places.find((x) => x.id === p.body.id); const b = r.places.find((x) => x.id === q.body.id);
    assert.match(a.label, /^masked-[0-9a-f]{12} \(이름 가림\)$/); assert.match(a.model, tok);
    // [m20](11-27 결정 — 짧은 이름 과잉 가림 방지): 3자 미만 주소는 여러 낱말 글 속에서 찾지 않는다 — 앞뒤 공백만 있는 통째 값은 가린다
    assert.equal(b.label, 'db rack spare'); assert.match(b.model, /^masked-[0-9a-f]{12}$/);
  }
  const by = hitsOf(await census());
  // 집계 주소 칸 = 받는 글이 바뀌었는가 — 'db' 는 줄 · 모델에서도 가려진다(전에는 원문인데 '가려져 보이는 글' 로 셌다) · 'db rack spare' 는 어느 칸에도 없다
  assert.deepEqual(by.get('db'), ['addr', 'addr', 'addr', 'addr']);
  assert.equal(by.get('db rack spare'), undefined);
});

test('R56S-1: 집계 주소 칸 ⇔ 응답 글이 바뀜 — 이름 칸(name)과 글 칸(text)이 같은 글에 같은 답(무작위)', async () => {
  await newRack('K2');
  const W = ['db', 'k7', 'rack', '12', 'idrac-n2.mgmt.example', '10.20.30.40', 'spare', '서버', '(db)', 'db,', 'K7', 'idrac-ab.\u0e44\u0e17\u0e22.example', 'idrac-ab.xn--o3cw4h.example', 'U3', '-', ' '];
  let seed = 56;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };   // 윗 비트로(아랫 비트는 주기가 짧다)
  const texts = new Set();
  while (texts.size < 50) { const n = 1 + rnd(3); const t = Array.from({ length: n }, () => W[rnd(W.length)]).join(rnd(4) ? ' ' : '  ').trim(); if (t) texts.add(t); }
  const ids = new Map();
  for (const t of texts) {
    const r = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: t, model: t } });
    assert.equal(r.statusCode, 200, JSON.stringify([t, r.body])); rev = r.body.rev; ids.set(r.body.id, t);
  }
  const adm = await room(rid, ADMIN);
  const r = await room(rid, OP_ALL);   // 전체 범위 operator — 시리얼을 보므로 태그 가림 없음(주소 가림만)
  const by = hitsOf(await census());
  for (const [id, t0] of ids) {
    const a = adm.places.find((x) => x.id === id); const p = r.places.find((x) => x.id === id);
    const t = a.label;   // 저장된 글(정리 뒤)
    assert.equal(p.label !== t, p.model !== a.model, JSON.stringify([t0, p.label, p.model]));
    const h = by.get(t) || [];
    assert.equal(h.includes('addr'), p.label !== t, JSON.stringify([t, h, p.label]));
  }
});

test('R56S-2: 허용 목록 밖 문자 체계가 든 등록 주소 — 숫자가 든 글 · 이력 · 판 목록 · 옛 행 · 퓨니코드 꼴도 가린다(50회차 판과 같게)', async () => {
  // 재료: 눈이 바꾼 host 는 URL 이 실제로 읽는 이름(퓨니코드)을 함께
  assert.deepEqual(M._hostsOfServerForTest({ host: 'https://idrac-ab.\u0e44\u0e17\u0e22.example' }), ['https://idrac-ab.   .example', 'idrac-ab.xn--o3cw4h.example']);
  assert.deepEqual(M._hostsOfServerForTest({ host: 'https://idrac-01.\u0e01\u0e23\u0e38\u0e07\u0e40\u0e17\u0e1e.corp.example' }), ['https://idrac-01.      .corp.example', 'idrac-01.xn--12cm2c2aw0k8b.corp.example']);
  for (const host of ['https://\uad00\ub9ac-07.\uc608\uc2dc.example', 'https://idrac-n2.mgmt.example', 'db', 'https://idrac-j2\u3002mgmt\u3002example', ' https://IDRAC-X1.mgmt.example ']) {
    assert.equal(M._hostsOfServerForTest({ host }).length, 1, host);   // 눈이 바꾸지 않은 host 는 `hostVariants` 가 이미 그 이름을 준다
  }
  // 몸이 빈 눈 꼴('https://')은 관문이 막는다(55회차) — 57회차부터 수집이 붙는 URL 이름(퓨니코드)은 따로 재료(R57L-2 고침 — 정리한 host 가 관문에서 떨어져도 URL 이름은 주소)
  assert.deepEqual(M._hostsOfServerForTest({ host: '\u0e44\u0e17\u0e22' }), ['xn--o3cw4h']);
  await newRack('K3');
  const lab = 'bmc idrac-ab.\u0e44\u0e17\u0e22.example';
  const p1 = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: lab, model: 'U12 console idrac-ab.\u0e44\u0e17\u0e22.example' } }); rev = p1.body.rev;
  const p2 = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: 'bmc idrac-ab.xn--o3cw4h.example', model: 'IDRAC-AB.XN--O3CW4H.EXAMPLE:443 rack 3' } }); rev = p2.body.rev;
  const old = await add('idrac-01.\u0e01\u0e23\u0e38\u0e07\u0e40\u0e17\u0e1e.corp.example');   // 51회차 전 옛 행(눈을 거치지 않은 원문)
  const ko = await add('bmc \uad00\ub9ac-07.\uc608\uc2dc.example 3');   // 대조군 — 한글 IDN 은 그 전부터 가림
  await R._resyncForTest();
  for (const user of ACC) {
    const r = await room(rid, user);
    const a = r.places.find((x) => x.id === p1.body.id); const b = r.places.find((x) => x.id === p2.body.id);
    assert.equal(a.label, 'bmc (주소 가림)', user.username); assert.equal(a.model, 'U12 console (주소 가림)', user.username);
    assert.match(b.label, /^bmc masked-[0-9a-f]{12}$/, user.username); assert.equal(b.model, '(주소 가림):443 rack 3', user.username);   // 포트가 붙은 낱말은 다른 주소와 같게(주소 몸만 바늘로)
    assert.equal(r.places.find((x) => x.id === old).label, '(주소 가림)', user.username);
    assert.doesNotMatch(r.places.find((x) => x.id === ko).label, /\uad00\ub9ac/, user.username);
    const logs = JSON.stringify(r.logs);
    assert.doesNotMatch(logs, /idrac-ab|xn--/i, user.username);
    const v = (await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } })).body;
    assert.equal(v.ok, true); assert.doesNotMatch(JSON.stringify(v.versions), /idrac-ab|xn--/i, user.username);
    for (const x of v.versions.slice(0, 3)) {
      const d = (await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(x.id) }, query: { corp: 'kr' } })).body;
      assert.doesNotMatch(JSON.stringify(d), /idrac-ab|xn--|\u0e44\u0e17\u0e22/i, `${user.username} ${x.id}`);
    }
  }
  // 집계: 가려져 보이는 글은 주소로
  const by = hitsOf(await census());
  for (const t of ['bmc idrac-ab.   .example', 'U12 console idrac-ab.   .example', 'bmc idrac-ab.xn--o3cw4h.example', 'idrac-01.\u0e01\u0e23\u0e38\u0e07\u0e40\u0e17\u0e1e.corp.example']) assert.ok((by.get(t) || []).includes('addr'), t);
  // 시리얼 칸 입력 검사(전체 범위 관리자 — 함대 색인)도 퓨니코드 꼴을 등록 주소로 거절
  const sx = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: 'x', serial: 'SN idrac-ab.xn--o3cw4h.example' } });
  assert.equal(sx.statusCode, 400, JSON.stringify(sx.body)); assert.match(sx.body.reason, /등록된 관리 주소/);
  // 관리자는 원문
  const adm = await room(rid, ADMIN);
  assert.equal(adm.places.find((x) => x.id === p2.body.id).label, 'bmc idrac-ab.xn--o3cw4h.example');
});

test('R56S-2: 범위 관리자 시리얼 칸 검사(scopedSerialHostHit)도 퓨니코드 꼴', async () => {
  const servers = [{ id: 'th', host: 'https://idrac-ab.\u0e44\u0e17\u0e22.example' }];
  assert.equal(await M.scopedSerialHostHit(['SN idrac-ab.xn--o3cw4h.example'], servers), true);
  assert.equal(await M.scopedSerialHostHit(['SN idrac-ab.   .example'], servers), true);
  assert.equal(await M.scopedSerialHostHit(['SN idrac-ac.xn--o3cw4h.example'], servers), false);
});

test('R56L-2: 주소 재료의 id 갈래도 host 갈래와 같은 관문 — 자리표시 · 숫자 묶음 id 는 바늘이 아니다(공개 이름 그대로 · 시리얼 1-2 받음) · FQDN · IP id 는 재료', async () => {
  for (const host of ['N/A', undefined, '', ' ']) {
    for (const id of ['1-2:443', 'none.', 'unknown:0', '1-2.', 'n/a:22']) assert.equal(M._hostOfServerForTest({ id, host }), '', JSON.stringify([id, host]));
    assert.equal(M._hostOfServerForTest({ id: 'srv-e9.mgmt.example', host }), 'srv-e9.mgmt.example', String(host));
    assert.equal(M._hostOfServerForTest({ id: '10.0.0.5', host }), '10.0.0.5', String(host));
    assert.equal(M._hostOfServerForTest({ id: 'SVTAG01', host }), '', String(host));   // 점 · 콜론 없는 id(서비스 태그 꼴)는 전처럼 재료가 아니다(3회차 점검 5)
  }
  RI.setCollectorServers('ca', 'kr', ['1-2:443', 'none.', 'unknown:0', 'srv-e9.mgmt.example'].map((id, i) => ({ id, name: `edge-${i}`, host: 'N/A', serviceTag: `TAGE${i}0001`, vcenterId: 'vc-a' })));
  await newRack('K4');
  const labels = ['랙 1-2', 'row 1-2 spare', 'phone-01 none', 'spare unknown unit', 'bmc srv-e9.mgmt.example'];
  const ids = [];
  for (const label of labels) { const r = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label } }); assert.equal(r.statusCode, 200); rev = r.body.rev; ids.push(r.body.id); }
  for (const user of ACC) {
    const r = await room(rid, user);
    const got = ids.map((id) => r.places.find((x) => x.id === id).label);
    assert.deepEqual(got.slice(0, 4), labels.slice(0, 4), user.username);
    assert.match(got[4], /^bmc masked-[0-9a-f]{12}$/, user.username);   // 대조군 — FQDN id 는 그대로 재료(숫자가 든 낱말은 토큰)
  }
  const sx = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: 'x', serial: '1-2' } });
  assert.equal(sx.statusCode, 200, JSON.stringify(sx.body)); rev = sx.body.rev;
  const sy = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: 'y', serial: 'srv-e9.mgmt.example' } });
  assert.equal(sy.statusCode, 400, JSON.stringify(sy.body));
  RI.setCollectorServers('ca', 'kr', []);
});

test('R56L-1: 값 하나의 비용이 길이에 비례하는 고리는 16개마다 양보한다(흡수 · 색인 · 바늘 · 태그 꼴 · 범위 시리얼 검사 · 출처 · 집계 첫 마디 · 법인 시리얼)', async () => {
  assert.equal(TS.VALUE_SLICE, 15);
  const N = 64; const want = N / (TS.VALUE_SLICE + 1);
  const spy = () => { const f = async () => { f.n += 1; }; f.n = 0; return f; };
  const servers = Array.from({ length: N }, (_, i) => ({ id: `s${i}`, host: `https://\uad00\ub9ac${i}.\uc608\uc2dc.example`, serviceTag: `TG${String(i).padStart(5, '0')}` }));
  const hosts = servers.map((x) => x.host);
  const rows = [
    ['fleetMaterialAsync', (p) => M.fleetMaterialAsync(servers, {}, p), want],
    ['hostIndexOfAsync(주소 고리 + 바늘 고리)', (p) => M.hostIndexOfAsync(hosts, p), 2 * want],
    ['needleIndexOfAsync', (p) => T.needleIndexOfAsync(hosts, {}, p), want],
    ['tagIndexOfAsync', (p) => T.tagIndexOfAsync(servers.map((x) => x.serviceTag), p), want],
    ['corpTagIndexOfAsync(정리 고리 + 꼴 고리)', (p) => M.corpTagIndexOfAsync(servers.map((x) => x.serviceTag), p), 2 * want],
    ['scopedSerialHostHit', (p) => M.scopedSerialHostHit(['zz-nothing-here'], servers, p), want],
    ['materialSources', (p) => M.materialSources(servers, { hosts: new Set(), tags: new Set() }, p), want],
    ['firstLabelsOf', (p) => M.firstLabelsOf(hosts, p), want],
  ];
  for (const [name, run, min] of rows) { const p = spy(); await run(p); assert.ok(p.n >= min, `${name}: 양보 ${p.n}번 < ${min}`); }
  // 집계 첫 마디 — 옮기기 전 라우트 고리와 같은 결과
  const fl = await M.firstLabelsOf(['https://idrac-n2.mgmt.example', '10.0.0.5', 'ab.c', 'IDRAC-Q9.corp.example:443', 'db', 'https://idrac-j2\u3002mgmt\u3002example'], TS.createYielder());
  assert.ok(fl.has('idrac-n2') && fl.has('idrac-q9') && fl.has('idrac-j2'), JSON.stringify([...fl]));
  assert.ok(![...fl].some((x) => x === '10' || x === 'ab' || x === 'db'), JSON.stringify([...fl]));
  // 개수 묶음(1,023 · 511)이 이 고리들로 돌아오지 않게 — 상수 비용 고리(4,095)만 남는다
  const strip = (await import('./_stripComments.js')).stripComments;
  for (const f of ['../src/rack/material.js', '../src/rack/textMask.js', '../src/routes/api/rack.js']) {
    const src = strip(fs.readFileSync(new URL(f, import.meta.url), 'utf8'));
    assert.doesNotMatch(src, /&\s*(?:1023|511|2047|255|127|63|31)\s*\)\s*===\s*0/, f);
  }
});

// 고치기 전(55회차 전) 구현 — 돌려주는 글의 기준
const lowRef = (s) => { const str = String(s ?? ''); if (/^[\x00-\x7f]*$/.test(str)) return str.toLowerCase(); let o = ''; for (const ch of str) { const l = ch.toLowerCase(); o += l.length === ch.length ? l : ch; } return o; };
const foldRef = (s) => {
  if (typeof s !== 'string') return s;
  let out = '';
  for (let i = 0; i < s.length; i += 1) { const c = s.charCodeAt(i); out += c < 0xc0 ? s[i] : String.fromCharCode(L.foldCode(c)); }
  return out;
};

test('R56L-3: 소문자 · 접기 결과는 그 전과 같다 — 전 BMP 단위 · 평면 1 전부 · 무작위 긴 글(안 바뀌는 긴 구간 · fromCharCode 묶음 경계 넘김)', () => {
  for (let c = 0; c < 0x10000; c += 1) {
    const ch = String.fromCharCode(c);
    for (const s of [ch, `x${ch}Y`, `${'\uac00'.repeat(20)}${ch}${'\u00c9'.repeat(3)}`]) {
      assert.equal(RN.lowSameLen(s), lowRef(s), `low U+${c.toString(16)}`);
      assert.equal(L.matchFold(s), foldRef(s), `fold U+${c.toString(16)}`);
    }
  }
  for (let cp = 0x10000; cp < 0x20000; cp += 1) { const s = `a${String.fromCodePoint(cp)}\u00c9`; assert.equal(RN.lowSameLen(s), lowRef(s), `low U+${cp.toString(16)}`); }
  for (let cp = 0x20000; cp < 0x110000; cp += 997) { const s = String.fromCodePoint(cp); assert.equal(RN.lowSameLen(s), lowRef(s), `low U+${cp.toString(16)}`); }
  let seed = 0x56b3;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
  const POOL = ['a', 'Z', '1', '.', ' ', '\u00c9', '\u00e9', '\u0130', '\u1e9e', '\u0149', '\u03a3', '\u03c3', '\u0394', '\u0416', '\uac00', '\uff21', '\u0301', '\u{10400}', '\u{1e900}', '\u{1d400}', '\ud800', '\udc00', '\u00df', '\u1f88', '\u2126', '\u212a', '\u{10c80}', '\u{16e40}'];
  const RUNS = ['abcdefghijklmnopq', '\uac00\ub098\ub2e4\ub77c\ub9c8\ubc14\uc0ac\uc544\uc790\ucc28\uce74\ud0c0\ud30c\ud558\uac00\ub098\ub2e4'];   // 안 바뀌는 긴 구간(첫 고침의 먼 구간 잘라 붙이기 문턱 16 을 넘는 길이 — 지금 판에서도 머리 · 꼬리 경계를 덮는다)
  const make = (len) => { let s = ''; while (s.length < len) s += rnd(5) ? POOL[rnd(POOL.length)] : RUNS[rnd(RUNS.length)]; return s; };
  const check = (s) => {
    assert.equal(RN.lowSameLen(s), lowRef(s), JSON.stringify(s.slice(0, 80)));
    assert.equal(L.matchFold(s), foldRef(s), JSON.stringify(s.slice(0, 80)));
    assert.equal(T.matchLow(s), lowRef(foldRef(s)), JSON.stringify(s.slice(0, 80)));
    assert.equal(RN.lowSameLen(s).length, s.length);
  };
  for (let k = 0; k < 3000; k += 1) check(make(rnd(700)));
  for (let k = 0; k < 6; k += 1) check(make(8192 + rnd(20000)));   // 코드 배열이 fromCharCode 묶음(8,192)을 넘는 글
  check('\u00c9'.repeat(20000)); check(`${'\uac00'.repeat(9000)}\u00c9`); check(`\u00c9${'\uac00'.repeat(9000)}`); check('\u{10400}'.repeat(9000));
});

v8.setFlagsFromString('--expose_gc');
const gc = vm.runInNewContext('gc');
const perItem = (inputs, build) => { gc(); gc(); const h0 = process.memoryUsage().heapUsed; const out = build(inputs); gc(); gc(); const r = (process.memoryUsage().heapUsed - h0) / inputs.length; assert.ok(out && inputs.length); return r; };
const flat = (s) => s.split('').join('');

test('R56L-3: 교대 꼴(바뀌는 글자 · 안 바뀌는 글자가 번갈아)도 결과가 평평하다(55회차 R55L-1 성질 유지) · 그 전(글자마다 잇기)보다 느리지 않다(새 프로세스에서)', async () => {
  const rep = (x, n) => x.repeat(Math.ceil(n / x.length)).slice(0, n);
  const N = 2000;
  const sets = {
    Ea: Array.from({ length: N }, (_, i) => flat(`${rep('\u00c9a', 250)}${String(i).padStart(5, '0')}`)),
    koTail: Array.from({ length: N }, (_, i) => flat(`${rep('\uac00\ub098', 250)}${String(i).padStart(5, '0')}\u00c9`)),
    deseret: Array.from({ length: N }, (_, i) => flat(`${rep('\u{10400}a', 250)}${String(i).padStart(5, '0')}`)),
  };
  for (const [name, xs] of Object.entries(sets)) {
    const build = (ys) => new Set(ys.map(T.matchLow));
    build(xs);
    const r = perItem(xs, build);
    assert.ok(r < 2000, `${name}: 글 하나에 ${Math.round(r)}B`);
  }
  // 속도: 55회차 전 구현(글자마다 잇기 — 앞 조각은 잘라 둠)과 순서를 돌려 가며 재서 가장 좋은 값끼리 · 결과를 읽는다(사슬은 읽을 때 평탄화 비용을 낸다).
  //   **새 자식 프로세스에서** 잰다 — 같은 프로세스에서는 앞 시험이 먹인 글(사슬 · 2바이트 · 자른 글)에 따라 JIT 상태가 갈려 같은 코드가 1~8배로 흔들렸다(56회차 메인 재현:
  //   `push` 로 쌓던 첫 고침은 이 시험만 돌 때 접기 1.5~2배 · 라우트 시험 뒤 0.9~1.2배 · 훑기 고리는 55회차 판도 라우트 시험 뒤 깨끗한 함수의 약 8배).
  //   55회차 판(글자마다 조각)은 이 방식으로 소문자 1.4~1.9배 · 접기 1.9~2.3배 · 이 판은 0.1~0.6배(끝 한 글자 · 안 바뀜 포함).
  const script = path.join(tmp, 'r56speed.mjs');
  fs.writeFileSync(script, `
const L = await import(${JSON.stringify(new URL('../src/rack/layout.js', import.meta.url).href)});
const RN = await import(${JSON.stringify(new URL('../src/util/ruleName.js', import.meta.url).href)});
const rep = (x, n) => x.repeat(Math.ceil(n / x.length)).slice(0, n);
const flat = (s) => s.split('').join('');
const lowPre = ${lowRef.toString()};
const foldPre = (s) => { let i = 0; for (; i < s.length; i += 1) { const c = s.charCodeAt(i); if (c >= 0xc0 && L.foldCode(c) !== c) break; } if (i === s.length) return s; let out = s.slice(0, i); for (; i < s.length; i += 1) { const c = s.charCodeAt(i); out += c < 0xc0 ? s[i] : String.fromCharCode(L.foldCode(c)); } return out; };
const cases = [['low Aé', RN.lowSameLen, lowPre, rep('A\\u00e9', 255)], ['low 가A', RN.lowSameLen, lowPre, rep('\\uac00A', 255)], ['low 𐐀a', RN.lowSameLen, lowPre, rep('\\u{10400}a', 255)],
  ['low 끝 하나', RN.lowSameLen, lowPre, rep('a', 254) + '\\u00c9'], ['fold éa', L.matchFold, foldPre, rep('\\u00e9a', 255)], ['fold 가é', L.matchFold, foldPre, rep('\\uac00\\u00e9', 255)],
  ['fold 앞 하나', L.matchFold, foldPre, '\\u00e9' + rep('a', 254)], ['fold 끝 하나', L.matchFold, foldPre, rep('a', 254) + '\\u00e9'], ['fold 안 바뀜', L.matchFold, foldPre, rep('a', 255)]];
const out = {};
for (const [name, fNew, fOld, x0] of cases) {
  const xs = Array.from({ length: 64 }, (_, j) => flat(x0 + j));
  const best = { n: Infinity, o: Infinity };
  for (let round = 0; round < 9; round += 1) {
    for (const [k, f] of (round % 2 ? [['n', fNew], ['o', fOld]] : [['o', fOld], ['n', fNew]])) {
      const t0 = process.hrtime.bigint(); let sink = 0;
      for (let r = 0; r < 1500; r += 1) { const y = f(xs[r & 63]); sink += y.charCodeAt(y.length >> 1); }
      const ms = Number(process.hrtime.bigint() - t0) / 1e6; if (ms < best[k]) best[k] = ms;
      if (!(sink > 0)) throw new Error('sink');
    }
  }
  out[name] = best;
}
process.stdout.write(JSON.stringify(out));
`);
  const { spawnSync } = await import('node:child_process');
  const LIM = { 'low Aé': 0.8, 'low 가A': 0.8, 'low 𐐀a': 0.8, 'low 끝 하나': 0.8, 'fold éa': 0.8, 'fold 가é': 0.8, 'fold 앞 하나': 1.0, 'fold 끝 하나': 1.0, 'fold 안 바뀜': 0.8 };
  // 57회차 R57W-4(W 재현 — 이 시험이 만든 것): 다른 시험과 CPU 를 나누면 약 1% 가 기준을 넘었다(부하 312회 중 3회 · 새 판이 앞서는 것은 최적화 단계 뒤의 일로 추정 —
  //   `--max-opt=2` 에서는 늘 넘는다). 기준값은 그대로 두고, 넘었을 때만 새 프로세스로 두 번 더 재서 **세 번 중 두 번** 통과로 판정한다(진짜 퇴행 — 56회차 변이 L3i 1.3~2.2배 — 은 세 번 다 넘는다).
  const measure = () => {
    const run = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 120000 });
    assert.equal(run.status, 0, run.stderr);
    const got = JSON.parse(run.stdout);
    assert.deepEqual(Object.keys(got).sort(), Object.keys(LIM).sort());
    return Object.entries(LIM).filter(([name, lim]) => !(got[name].n < got[name].o * lim))
      .map(([name, lim]) => `${name}: 새 ${got[name].n.toFixed(2)}ms · 55회차 전 ${got[name].o.toFixed(2)}ms(기준 ${lim}배)`);
  };
  const tries = [measure()];
  if (tries[0].length) tries.push(measure(), measure());
  assert.ok(tries.filter((b) => !b.length).length >= (tries.length === 1 ? 1 : 2), JSON.stringify(tries));
  // 첫 후보까지 정규식으로 건너뛰는 배선(소문자 쪽은 위 기준이 55회차 전 판의 느린 글자별 `toLowerCase` 와 견줘 잡지 못한다)
  const strip = (await import('./_stripComments.js')).stripComments;
  assert.ok(strip(fs.readFileSync(new URL('../src/util/ruleName.js', import.meta.url), 'utf8')).includes('let i = str.search(LOW_FROM);\n  if (i < 0) return str;'));
  assert.ok(strip(fs.readFileSync(new URL('../src/rack/layout.js', import.meta.url), 'utf8')).includes('let i = s.search(FOLD_FROM);\n  if (i < 0) return s;'));
  // 꼬리 배열은 꼬리 길이로 미리 만든다 — 56회차 변이 L3i(`[]` 로 두고 칸 번호로 키움)는 결과가 같고 1.3~2.2배 느렸는데(메인 측정 · 깨끗한 · 더럽힌 프로세스 모두)
  //   위 기준(55회차 전 판의 0.8배)은 그 차이를 넉넉히 지나 잡지 못한다 — 기준을 좁히면 다른 기계에서 거짓 실패가 나므로 배선으로 고정한다.
  assert.ok(strip(fs.readFileSync(new URL('../src/util/ruleName.js', import.meta.url), 'utf8')).includes('const n = str.length; const codes = new Array(n - i);'));
  assert.ok(strip(fs.readFileSync(new URL('../src/rack/layout.js', import.meta.url), 'utf8')).includes('const n = s.length; const codes = new Array(n - i);'));
});

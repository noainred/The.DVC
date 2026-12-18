// 랙 실장도 39회차 R39S-1(낮음 · 그 전부터 — 랙 가림이 공용 `hostVariants` 를 쓴 1회차부터 · S 재현 · 메인 재현) 회귀.
//   이체 마침표('。' U+3002 · '｡' U+FF61) · 전각 글자 · 사용자 정보('root@') · 퍼센트 꼴('%2D')로 등록한 iDRAC 주소는 수집(fetch)이 URL 로 읽어
//   'idrac-j2.mgmt.example' 같은 정상 이름으로 붙는데, 가림 바늘은 입력한 꼴뿐이라 같은 이름을 정상 표기로 적은 장비 이름 · 랙 · 전산실 이름 · 이력 · 판 글이
//   조회 계정(전체 범위 · 범위 operator)에 원문으로 나갔고 시리얼 칸 검사(전체 범위 관리자 · 범위 관리자)도 통과했다 · 가림 집계는 '지금 가림' 이 아니라 '첫 마디' 로 셌다.
//   고침: `auth/addressMask.js hostVariants` 가 URL(https)로 읽은 호스트 이름(`urlHostStem` — 끝 점 · 대괄호를 뗀 꼴 · 비 ASCII · '%' · '@' · '\' 가 있을 때만 · 값마다 기억)을
//   맨 뒤에 더한다 · `rack/material.js hostBody` 도 그 이름으로 자리표시를 판정한다('1-2。' 이 '1-2' 바늘을 만들지 않게 — 18회차 M18-1 · 38회차 '1-2.' 결정 유지).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr39-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const AM = await import(`${S}/auth/addressMask.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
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
const ADMIN = U('admin', 'admin'); const ADM_A = U('adm-a', 'admin', ['vc-a']); const OP_ALL = U('op', 'operator'); const OP_A = U('op-a', 'operator', ['vc-a']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');

test('urlHostStem — URL 이 읽는 이름 · ASCII 평문은 계산하지 않는다 · 못 읽으면 빈 글', () => {
  const cases = [
    ['https://idrac-j2。mgmt。example', 'idrac-j2.mgmt.example'], ['idrac-j1.mgmt.example。', 'idrac-j1.mgmt.example'],
    ['https://idrac-j3.mgmt.example｡:443/redfish', 'idrac-j3.mgmt.example'], ['ｉｄｒａｃ-j4．Mgmt．Example', 'idrac-j4.mgmt.example'],
    ['https://root@idrac-j5.mgmt.example/', 'idrac-j5.mgmt.example'], ['idrac%2Dj6.mgmt.example', 'idrac-j6.mgmt.example'],
    ['redfish://idrac-j7。mgmt。example', 'idrac-j7.mgmt.example'], ['https://Bücher.example', 'xn--bcher-kva.example'],
    ['https://root@[2001:DB8::7]:443/', '2001:db8::7'],   // 대괄호를 뗀다(다른 변형과 같은 꼴)
  ];
  for (const [h, want] of cases) assert.equal(AM.urlHostStem(h), want, h);
  // 40회차: 대괄호 IPv6 는 평문 꼴이 아니라 URL 로 읽는다(이름이 몸과 같으면 변형 목록은 그대로 — `rackR40fix1208`)
  for (const h of ['https://STOR01.Corp:8080/', 'idrac-a1.mgmt.example.', '10.0.0.5', '']) assert.equal(AM.urlHostStem(h), '', `ASCII 평문은 계산하지 않는다: ${h}`);
  for (const h of ['bad host。x', 'x%zz', 'a@b@', null, undefined, 42]) assert.equal(AM.urlHostStem(h), '', `URL 로 읽히지 않으면 빈 글: ${h}`);
  assert.equal(AM.urlHostStem('https://idrac-j2。mgmt。example'), 'idrac-j2.mgmt.example', '두 번째(기억한 값)도 같다');
});

test('hostVariants — URL 이름은 맨 뒤에 · ASCII 평문 주소는 38회차 목록 그대로', () => {
  assert.deepEqual(AM.hostVariants('https://idrac-j2。mgmt。example'), ['https://idrac-j2。mgmt。example', 'idrac-j2。mgmt。example', 'idrac-j2.mgmt.example']);
  assert.deepEqual(AM.hostVariants('https://STOR01.Corp:8080/'), ['https://STOR01.Corp:8080/', 'STOR01.Corp', 'https://stor01.corp:8080/', 'stor01.corp']);
  assert.deepEqual(AM.hostVariants('https://idrac-t1.mgmt.example.'), ['https://idrac-t1.mgmt.example.', 'idrac-t1.mgmt.example.', 'idrac-t1.mgmt.example']);
});

test('공용 치환기 — 이체 마침표로 등록한 주소의 정상 표기 오류 문구도 가린다(다른 화면 · 39회차 S 추정을 함수로 고정)', () => {
  const s = AM.makeScrubber(['https://idrac-i1.mgmt.example。', 'https://cs02。corp。example:8443/']);
  const out = s('getaddrinfo ENOTFOUND idrac-i1.mgmt.example. · TLS cs02.corp.example:8443 거부');
  assert.ok(!out.includes('idrac-i1') && !out.includes('cs02'), out);
  const m = AM.addressMatcher(['https://idrac-i1.mgmt.example。']);
  assert.equal(m('IDRAC-I1.mgmt.example'), true, '식별자 칸 판정(addressMatcher)도 같은 이름');
});

let roomId; let rackId; let rev = 0;
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });

test('준비 — 이체 마침표 · 반각 마침표 · 사용자 정보 등록 주소 · 대조(정상 등록) · 두 마디 숫자 + 이체 마침표(자리표시)', async () => {
  for (const s of [
    { id: 's-j1', name: 'idrac-j1.mgmt.example', host: 'idrac-j1.mgmt.example。', serviceTag: 'TGJ0001' },
    { id: 's-j2', name: 'srv-j2', host: 'https://idrac-j2。mgmt。example', serviceTag: 'TGJ0002' },
    { id: 's-j3', name: 'srv-j3', host: 'https://IDRAC-J3.Mgmt.Example｡', serviceTag: 'TGJ0003' },
    { id: 's-j5', name: 'srv-j5', host: 'https://root@idrac-j5.mgmt.example/', serviceTag: 'TGJ0005' },
    { id: 's-j9', name: 'srv-j9', host: 'idrac-j9.mgmt.example', serviceTag: 'TGJ0009' },
    { id: 's-12', name: 'srv-12', host: '1-2。', serviceTag: 'TGJ0012' },
  ]) assert.equal(registry.addServer({ ...s, username: 'root', password: 'x', vcenterId: 'vc-a' }).ok, true, s.id);
  assert.equal(M._hostOfServerForTest({ id: 'x', host: '1-2。' }), '', "'1-2。' 은 '1-2' 와 같은 자리표시(18회차 M18-1)");
  assert.equal(M._hostOfServerForTest({ id: 'x', host: 'https://idrac-j2。mgmt。example' }), 'https://idrac-j2。mgmt。example');
  const site = await op({ op: 'site.add', corpId: 'kr', name: 'DC idrac-j2.mgmt.example' });
  assert.equal(site.statusCode, 200, JSON.stringify(site.body));
  const room = await op({ op: 'room.add', siteId: site.body.id, name: 'Room IDRAC-J3.mgmt.example' });
  roomId = room.body.id;
  const k = await op({ op: 'rack.add', roomId, rev, rack: { name: 'R idrac-j5.mgmt.example', heightU: 42, row: 'row idrac-j2.mgmt.example', role: 'role idrac-j3.mgmt.example' } });
  assert.equal(k.statusCode, 200, JSON.stringify(k.body)); rackId = k.body.id; rev = k.body.rev;
  // 놓기 흐름 — 화면은 미배치 서버의 이름을 등록부 이름으로 채운다(s-j1 의 이름 = 주소의 정상 표기)
  const p1 = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'server', label: 'idrac-j1.mgmt.example', serial: 'TGJ0001' } });
  assert.equal(p1.statusCode, 200, JSON.stringify(p1.body)); rev = p1.body.rev;
  const labels = ['bmc idrac-j2.mgmt.example rear', 'see https://IDRAC-J2.MGMT.EXAMPLE/ui', 'bmc idrac-j3.mgmt.example rear', 'kvm idrac-j5.mgmt.example', 'bmc idrac-j9.mgmt.example rear', '랙 1-2 spare'];
  for (const [i, label] of labels.entries()) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: i + 2, uSize: 1, kind: 'other', label, model: i === 0 ? 'M idrac-j3.mgmt.example' : '' } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  }
  const second = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body.places.find((x) => x.uStart === 2);
  const mv = await op({ op: 'place.update', rev, id: second.id, rackId, place: { uStart: 20 } });
  assert.equal(mv.statusCode, 200, JSON.stringify(mv.body)); rev = mv.body.rev;
});

const allText = async (user) => {
  const tree = (await call('GET /tools/rack', { user })).body;
  const room = (await call('GET /tools/rack/room/:id', { user, params: { id: roomId } })).body;
  const list = (await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } })).body;
  const details = [];
  for (const v of list.versions || []) details.push((await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(v.id) }, query: { corp: 'kr' } })).body);
  return { tree: JSON.stringify(tree), room: JSON.stringify(room), list: JSON.stringify(list), details: JSON.stringify(details) };
};

test('조회 계정(전체 범위 · 범위 operator) — 정상 표기로 적은 등록 주소가 어느 응답에도 원문으로 나가지 않는다', async () => {
  for (const user of [OP_ALL, OP_A]) {
    const t = await allText(user);
    for (const [where, text] of Object.entries(t)) {
      const low = text.toLowerCase();
      for (const sec of ['idrac-j1', 'idrac-j2', 'idrac-j3', 'idrac-j5', 'idrac-j9']) assert.ok(!low.includes(sec), `${user.username} · ${where}: ‘${sec}’ 가 남았다`);
    }
    assert.ok(t.room.includes('랙 1-2 spare'), `${user.username}: 두 마디 숫자 이름은 그대로(자리표시는 바늘이 아니다)`);
  }
  const a = await allText(ADMIN);
  assert.ok(a.room.includes('bmc idrac-j2.mgmt.example rear') && a.tree.includes('DC idrac-j2.mgmt.example'), '관리자는 원문');
});

test('가림 집계 — 정상 표기 글을 “지금 가림(주소)” 으로 센다', async () => {
  const c = await call('GET /tools/rack/mask-census', { user: ADMIN });
  assert.equal(c.statusCode, 200, JSON.stringify(c.body));
  assert.equal(c.body.sum.firstLabel, 0, JSON.stringify(c.body.sum));
  assert.ok(c.body.sum.addr >= 6, JSON.stringify(c.body.sum));
});

test('시리얼 칸 검사 — 정상 표기로 적으면 400(전체 범위 관리자 · 범위 관리자) · 대조 200', async () => {
  for (const user of [ADMIN, ADM_A]) {
    for (const ser of ['idrac-j1.mgmt.example', 'IDRAC-J2.mgmt.example', 'idrac-j3.mgmt.example', 'idrac-j5.mgmt.example', 'idrac-j2。mgmt。example']) {
      const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 30, uSize: 1, kind: 'other', label: 'x', serial: ser } }, user);
      assert.equal(p.statusCode, 400, `${user.username} · ${ser}: ${JSON.stringify(p.body)}`);
      assert.match(p.body.reason, /시리얼 칸에 등록된 관리 주소/);
    }
    for (const ser of ['SRV-J1-SPARE', '1-2']) {
      const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 30, uSize: 1, kind: 'other', label: 'x', serial: ser } }, user);
      assert.equal(p.statusCode, 200, `${user.username} · ${ser}: ${JSON.stringify(p.body)}`); rev = p.body.rev;
      const rm = await op({ op: 'place.remove', rev, id: p.body.id }, user);
      assert.equal(rm.statusCode, 200, JSON.stringify(rm.body)); rev = rm.body.rev;
    }
  }
});

// 랙 실장도 38회차 R38S-1(낮음 · 그 전부터 — 랙 가림이 공용 `hostVariants` 를 쓴 1회차부터 · S 재현 · 메인 재현) 회귀.
//   끝에 점이 붙은 FQDN(DNS 절대 이름 'idrac-t1.mgmt.example.')으로 등록한 iDRAC 은 가림 바늘이 점 붙은 꼴뿐이라, 같은 이름을 점 없이 적은
//   랙 · 전산실 · 데이터센터 이름 · 장비 이름 · 이력 · 판 글이 조회 계정(전체 범위 · 범위 operator)에 원문으로 나갔고, 시리얼 칸 검사(전체 범위 관리자의 함대 색인 ·
//   범위 관리자의 `scopedSerialHostHit`)도 통과했다(반대 방향 — 점 없이 등록 · 글에 점 — 은 짧은 바늘이 먼저 걸려 가려졌다).
//   고침: `auth/addressMask.js hostVariants` 가 끝 점을 뗀 몸(과 그 소문자)을 더한다(떼기는 선형 `trimTrailingDots`) · `rack/material.js hostBody` 도 같은 몸으로
//   자리표시를 판정한다('1-2.' 가 '1-2' 바늘을 만들지 않게 — 18회차 M18-1 결정 유지).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr38-'));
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

test('hostVariants — 끝 점을 뗀 몸과 그 소문자를 더한다 · 끝 점이 없으면 예전 목록 그대로', () => {
  const v1 = AM.hostVariants('https://idrac-t1.mgmt.example.');
  assert.ok(v1.includes('https://idrac-t1.mgmt.example.') && v1.includes('idrac-t1.mgmt.example.'), '원문 · 몸은 그대로');
  assert.ok(v1.includes('idrac-t1.mgmt.example'), JSON.stringify(v1));
  const v2 = AM.hostVariants('https://IDRAC-T2.Mgmt.Example..:443/redfish');
  assert.ok(v2.includes('IDRAC-T2.Mgmt.Example') && v2.includes('idrac-t2.mgmt.example'), JSON.stringify(v2));
  // 끝 점이 없으면 110회차 목록 그대로(순서 포함 — 공용 치환기의 같은 길이 순서가 바뀌지 않게)
  assert.deepEqual(AM.hostVariants('https://STOR01.Corp:8080/'), ['https://STOR01.Corp:8080/', 'STOR01.Corp', 'https://stor01.corp:8080/', 'stor01.corp']);
  assert.deepEqual(AM.hostVariants('10.0.0.5'), ['10.0.0.5']);
  assert.deepEqual(AM.hostVariants('...'), ['...'], '점뿐이면 뗀 몸(빈 글)은 넣지 않는다');
  assert.deepEqual(AM.hostVariants(''), []);
  assert.equal(AM.trimTrailingDots('a.b..'), 'a.b'); assert.equal(AM.trimTrailingDots('a.b'), 'a.b'); assert.equal(AM.trimTrailingDots('..'), '');
});

test('trimTrailingDots 는 선형이다(점이 긴 글 — `/\\.+$/` 는 되짚어 제곱) — 비율로', () => {
  const t = (n) => { const x = `${'.'.repeat(n)}x`; const a = process.hrtime.bigint(); for (let i = 0; i < 5; i += 1) AM.trimTrailingDots(x); AM.hostVariants(x); return Number(process.hrtime.bigint() - a); };
  t(2000);
  const small = Math.min(t(4000), t(4000), t(4000)); const big = Math.min(t(40000), t(40000), t(40000));
  assert.ok(big < Math.max(small, 200_000) * 40, `4천 → 4만 비율 ${(big / Math.max(small, 1)).toFixed(1)}(선형이면 10 안팎 · 제곱이면 100)`);
});

test('공용 치환기 — 끝 점으로 등록한 주소를 점 없이 적은 오류 문구도 가린다', () => {
  const s = AM.makeScrubber(['https://cs01.corp.example.']);
  const out = s('getaddrinfo ENOTFOUND cs01.corp.example · TLS cs01.corp.example:443');
  assert.ok(!out.includes('cs01'), out);
});

let roomId; let rackId; let rev = 0;
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });

test('준비 — 끝 점 등록 주소 둘 · 대조(점 없이 등록) 하나 · 두 마디 숫자 + 끝 점(자리표시)', async () => {
  for (const s of [
    { id: 's-t1', name: 'srv-t1', host: 'idrac-t1.mgmt.example.', serviceTag: 'TDT0001' },
    { id: 's-t2', name: 'srv-t2', host: 'https://IDRAC-T2.Mgmt.Example..', serviceTag: 'TDT0002' },
    { id: 's-t3', name: 'srv-t3', host: 'idrac-t3.mgmt.example', serviceTag: 'TDT0003' },
    { id: 's-12', name: 'srv-12', host: '1-2.', serviceTag: 'TDT0012' },
  ]) assert.equal(registry.addServer({ ...s, username: 'root', password: 'x', vcenterId: 'vc-a' }).ok, true, s.id);
  assert.equal(M._hostOfServerForTest({ id: 'x', host: '1-2.' }), '', "'1-2.' 은 '1-2' 와 같은 자리표시(18회차 M18-1)");
  assert.equal(M._hostOfServerForTest({ id: 'x', host: 'idrac-t1.mgmt.example.' }), 'idrac-t1.mgmt.example.');
  const site = await op({ op: 'site.add', corpId: 'kr', name: 'DC idrac-t1.mgmt.example' });
  assert.equal(site.statusCode, 200, JSON.stringify(site.body));
  const room = await op({ op: 'room.add', siteId: site.body.id, name: 'Room IDRAC-T2.mgmt.example' });
  roomId = room.body.id;
  const k = await op({ op: 'rack.add', roomId, rev, rack: { name: 'R idrac-t1.mgmt.example', heightU: 42, row: 'row idrac-t2.mgmt.example', role: 'role idrac-t1.mgmt.example' } });
  assert.equal(k.statusCode, 200, JSON.stringify(k.body)); rackId = k.body.id; rev = k.body.rev;
  const labels = ['bmc idrac-t1.mgmt.example rear', 'bmc idrac-t1.mgmt.example. rear', 'see https://idrac-t1.mgmt.example/ui', 'bmc IDRAC-T2.MGMT.EXAMPLE rear', 'bmc idrac-t3.mgmt.example rear', '랙 1-2 spare'];
  for (const [i, label] of labels.entries()) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: i + 1, uSize: 1, kind: 'other', label, model: i === 0 ? 'M idrac-t2.mgmt.example' : '' } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  }
  // 옮기기 — 이력 글에 랙 이름이 실린다
  const first = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body.places.find((x) => x.uStart === 1);
  const mv = await op({ op: 'place.update', rev, id: first.id, rackId, place: { uStart: 20 } });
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

test('조회 계정(전체 범위 · 범위 operator) — 끝 점으로 등록한 주소를 점 없이 · 대문자로 적은 글이 어느 응답에도 원문으로 나가지 않는다', async () => {
  for (const user of [OP_ALL, OP_A]) {
    const t = await allText(user);
    for (const [where, text] of Object.entries(t)) {
      const low = text.toLowerCase();
      for (const sec of ['idrac-t1', 'idrac-t2', 'idrac-t3']) assert.ok(!low.includes(sec), `${user.username} · ${where}: ‘${sec}’ 가 남았다`);
    }
    // 자리표시('1-2.' 등록)는 바늘이 아니다 — '랙 1-2 spare' 는 그대로(과잉 가림 없음)
    assert.ok(t.room.includes('랙 1-2 spare'), `${user.username}: 두 마디 숫자 이름은 그대로`);
  }
  // 관리자는 원문
  const a = await allText(ADMIN);
  assert.ok(a.room.includes('bmc idrac-t1.mgmt.example rear') && a.tree.includes('DC idrac-t1.mgmt.example'));
});

test('시리얼 칸 검사 — 끝 점 등록 주소를 점 없이 적으면 400(전체 범위 관리자 · 범위 관리자) · 대조 200', async () => {
  for (const user of [ADMIN, ADM_A]) {
    for (const ser of ['idrac-t1.mgmt.example', 'IDRAC-T2.mgmt.example', 'idrac-t1.mgmt.example.', 'idrac-t3.mgmt.example.']) {
      const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 30, uSize: 1, kind: 'other', label: 'x', serial: ser } }, user);
      assert.equal(p.statusCode, 400, `${user.username} · ${ser}: ${JSON.stringify(p.body)}`);
      assert.match(p.body.reason, /시리얼 칸에 등록된 관리 주소/);
    }
    for (const ser of ['SRV-T1-SPARE', '1-2']) {
      const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 30, uSize: 1, kind: 'other', label: 'x', serial: ser } }, user);
      assert.equal(p.statusCode, 200, `${user.username} · ${ser}: ${JSON.stringify(p.body)}`); rev = p.body.rev;
      const rm = await op({ op: 'place.remove', rev, id: p.body.id }, user);
      assert.equal(rm.statusCode, 200, JSON.stringify(rm.body)); rev = rm.body.rev;
    }
  }
});

import './_isolateConfig.js';
/**
 * test/cvpLocateMask364.test.js — v3.64 위치 찾기 MAC 가림(사용자 2026-12-02 '위치 찾기도 MAC 가리게 맞춰줘').
 *  ① 순수: maskLocateMacs — 찾은 MAC · 대상 NIC MAC · 가장자리 · 지나는 곳을 가리고 개수 · 질의 글자는 그대로
 *  ② 라우트: 비관리자 판본은 MAC 가림 · 관리자는 원문 · 같은 질의를 동시에 보내도 판본이 섞이지 않는다(합류 키에 관리자 여부)
 *  ③ 경로 추적과 같은 가림 글자 하나
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvplocmask364-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';

const NET = await import('../src/routes/api/cvpNet.js');
const ADMIN = { username: 'noainred', role: 'admin', scope: null };
const OPER = { username: 'op1', role: 'operator', scope: null };   // 도구 권한이 있는 비관리자
let srv; let base; let cvpId;

before(async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const reg = await import('../src/cvp/registry.js');
  const app = express();
  app.use(express.json());
  // 요청마다 사용자를 머리글로 고른다 — 관리자 · 비관리자 요청을 **동시에** 보낼 수 있게
  app.use((req, _res, next) => { req.user = req.get('x-test-user') === 'op' ? OPER : ADMIN; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
  cvpId = reg.saveServer({ name: 'CVP-L', host: 'https://10.99.0.61', authMode: 'token', token: 't', agent: '' }).id;
  // 시리얼 · 이름 없는 장비(키 = 시스템 MAC)가 VM MAC 을 배운 상태 — 반증 LM1
  const cdb = await import('../src/cvp/db.js');
  const H = 3600_000; const ts = Math.floor(Date.now() / H) * H;
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73aabbcc', ts, hostname: '', ports: [{ name: 'Ethernet5', oper: 'up', admin: 'up', desc: '' }] }] });
  await cdb.saveL2('', cvpId, [{ key: '001c73aabbcc', ts, fdb: [{ mac: '0050569a0b0c', vlan: 10, port: 'Ethernet5' }], lldp: [] }]);
  // 이름이 우연히 MAC 모양인 정상 장비(시리얼 키 — 반증 NL1)
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: 'JPE00000009', ts, hostname: 'cafe12345678', ports: [{ name: 'Ethernet7', oper: 'up', admin: 'up', desc: '' }] }] });
  await cdb.saveL2('', cvpId, [{ key: 'JPE00000009', ts, fdb: [{ mac: '0050569a0b0e', vlan: 10, port: 'Ethernet7' }], lldp: [] }]);
});
after(() => { try { srv?.close(); } catch { /* */ } try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const get = async (p, who) => {
  const r = await fetch(`${base}${p}`, { headers: who === 'op' ? { 'x-test-user': 'op' } : {} });
  return { s: r.status, j: await r.json() };
};

test('① 순수 — 찾은 MAC · 대상 NIC MAC · 가장자리 · 지나는 곳을 가리고 개수 · 질의 글자는 그대로', () => {
  const body = {
    query: { kind: 'mac', value: '001122334455' }, macs: ['001122334455', 'aabbccddeeff'],
    subjects: [{ type: 'vm', name: 'web01', ips: ['10.1.0.5'], macs: ['aabbccddeeff'] }, { type: 'host', name: 'esx01', macs: [] }],
    edge: [{ hostname: 'leaf1', port: 'Ethernet5', mac: 'aabbccddeeff', vlan: 10 }], transit: [{ hostname: 'spine1', port: 'Ethernet1', mac: '001122334455' }],
    l2: { devices: 3 },
  };
  const m = NET.maskLocateMacs(body);
  assert.equal(m.macHidden, true);
  assert.deepEqual(m.macs, [NET.MAC_MASK, NET.MAC_MASK], '개수는 그대로');
  assert.deepEqual(m.subjects[0].macs, [NET.MAC_MASK]);
  assert.deepEqual(m.subjects[1].macs, [], '빈 목록은 빈 목록');
  assert.equal(m.subjects[0].ips[0], '10.1.0.5', 'IP 는 이번 가림 대상이 아니다(⑭ 와 같다)');
  assert.equal(m.edge[0].mac, NET.MAC_MASK);
  assert.equal(m.edge[0].port, 'Ethernet5', '장비 · 포트는 보인다');
  assert.equal(m.transit[0].mac, NET.MAC_MASK);
  assert.equal(m.query.value, '001122334455', '사용자가 넣은 질의 글자는 그대로');
  assert.ok(!JSON.stringify({ ...m, query: null }).includes('aabbccddeeff'), '질의 밖 어디에도 MAC 원문이 남지 않는다');
  assert.equal(body.macs[0], '001122334455', '원본은 바꾸지 않는다(⑭ 가 같은 계산 결과를 쓴다)');
});

test('② 라우트 — 비관리자는 MAC 가림 · 관리자는 원문', async () => {
  const op = await get('/tools/cvp/locate?q=00:11:22:33:44:55', 'op');
  assert.equal(op.s, 200);
  assert.equal(op.j.macHidden, true);
  assert.deepEqual(op.j.macs, [NET.MAC_MASK]);
  const ad = await get('/tools/cvp/locate?q=00:11:22:33:44:55');
  assert.equal(ad.s, 200);
  assert.equal(ad.j.macHidden, undefined);
  assert.deepEqual(ad.j.macs, ['001122334455']);
});

test('② 같은 질의를 관리자 · 비관리자가 동시에 보내도 판본이 섞이지 않는다(합류 키에 관리자 여부)', async () => {
  // 계정마다 새 계산 시작 상한(heavyGate START_BURST 12)이 있어 회차를 줄인다 — 앞 시험까지 합쳐 계정당 8건
  for (let i = 0; i < 3; i++) {
    const q = `/tools/cvp/locate?q=aa:bb:cc:dd:ee:0${i}`;
    const [a, o] = await Promise.all([get(q), get(q, 'op')]);
    assert.deepEqual([a.s, o.s], [200, 200]);
    assert.deepEqual(a.j.macs, [`aabbccddee0${i}`], '관리자는 원문');
    assert.deepEqual(o.j.macs, [NET.MAC_MASK], '비관리자는 가림(관리자 답에 합류하지 않는다)');
    const [o2, a2] = await Promise.all([get(q, 'op'), get(q)]);
    assert.deepEqual(a2.j.macs, [`aabbccddee0${i}`], '비관리자가 먼저여도 관리자는 원문(가린 답에 합류하지 않는다)');
    assert.deepEqual(o2.j.macs, [NET.MAC_MASK]);
  }
});

test('② 시리얼 · 이름 없는 장비 — 비관리자 답에 장비 키(시스템 MAC)가 이름 · 키로 남지 않는다(반증 LM1)', async () => {
  const op = await get('/tools/cvp/locate?q=00:50:56:9a:0b:0c', 'op');
  assert.equal(op.s, 200);
  const rows = [...(op.j.edge || []), ...(op.j.transit || [])];
  assert.ok(rows.length >= 1, '그 장비 포트가 답에 나온다');
  assert.ok(!JSON.stringify({ ...op.j, query: null }).includes('001c73aabbcc'), '장비 MAC 원문이 어디에도 없다');
  assert.ok(!JSON.stringify({ ...op.j, query: null }).includes('0050569a0b0c'), '찾은 MAC 원문도 없다');
  assert.equal(rows[0].hostname, NET.NAMELESS);
  assert.equal(rows[0].keyMasked, true, '화면이 장비 상세 열기를 막는다');
  const ad = await get('/tools/cvp/locate?q=00:50:56:9a:0b:0c');
  const arow = [...(ad.j.edge || []), ...(ad.j.transit || [])][0];
  assert.equal(arow.key, '001c73aabbcc', '관리자는 원문(장비 상세를 열 수 있다)');
  assert.equal(arow.keyMasked, undefined);
});

test('② 경로 추적 끝 장비 이름도 가린다(반증 LM1 — 홉 이름은 가렸는데 끝 칸만 빠졌다)', async () => {
  const op = await get('/tools/cvp/path?a=00:50:56:9a:0b:0c&b=00:50:56:9a:0b:0d', 'op');
  assert.equal(op.s, 200);
  assert.equal(op.j.a.edge?.hostname, NET.NAMELESS);
  assert.ok(!JSON.stringify({ ...op.j, a: { ...op.j.a, label: null }, b: { ...op.j.b, label: null } }).includes('001c73aabbcc'), '장비 MAC 원문이 경로 답에도 없다');
  const ad = await get('/tools/cvp/path?a=00:50:56:9a:0b:0c&b=00:50:56:9a:0b:0d');
  assert.equal(ad.j.a.edge?.hostname, '001c73aabbcc');
});

test('② 이름이 MAC 모양인 정상 장비는 위치 찾기 · 경로 추적 끝 · 홉 이름이 모두 같다(반증 NL1)', async () => {
  // v3.65(사용자 2026-12-02 "그 세 곳도 MAC 가려줘" · 반증 3차 뒤 구조): 비관리자 CVP 응답의 MAC 모양 글자는 전부 가린다(cvp/keyMask.js) —
  //   장비가 정한 MAC 모양 이름도 '(MAC 가림)'. 두 화면이 **같은 글자**인 것(NL1 의 뜻)은 그대로 고정하고, 관리자는 원문.
  const { MAC_HIDDEN } = await import('../src/cvp/keyMask.js');
  const loc = await get('/tools/cvp/locate?q=00:50:56:9a:0b:0e', 'op');
  assert.equal([...(loc.j.edge || []), ...(loc.j.transit || [])][0]?.hostname, MAC_HIDDEN);
  const pth = await get('/tools/cvp/path?a=00:50:56:9a:0b:0e&b=00:50:56:9a:0b:0d', 'op');
  assert.equal(pth.j.a.edge?.hostname, MAC_HIDDEN, '경로 추적 끝도 같은 글자');
  const adLoc = await get('/tools/cvp/locate?q=00:50:56:9a:0b:0e');
  assert.equal([...(adLoc.j.edge || []), ...(adLoc.j.transit || [])][0]?.hostname, 'cafe12345678', '관리자는 원문');
});

test('② 이름 = 키(MAC)인 장비 — 경로 표 상태 이름도 가린다(판정 하나 — nameFromMacKey)', async () => {
  const l3 = await import('../src/cvp/l3/store.js');
  await l3.saveL3('', cvpId, [{ key: '001c73aabb99', hostname: '001c73aabb99', ts: Date.now(), ips: [] }]);
  const op = await get('/tools/cvp/path/l3', 'op');
  assert.ok(!JSON.stringify(op.j).includes('001c73aabb99'), '이름 = 키(MAC)여도 원문이 남지 않는다');
});

test('② 순수 — 이름 있는 장비 · 시리얼 키는 그대로 · 이름이 MAC 모양인 정상 장비도 그대로(반증 NL1) · 4-4-4 하이픈 키는 가림(반증 NL2)', () => {
  const m = NET.maskLocateMacs({ edge: [{ hostname: 'leaf1', key: 'JPE12345678', mac: 'aabbccddeeff' },
    { hostname: 'cafe12345678', key: 'JPE00000001', mac: 'aabbccddee01' },
    { hostname: '001c-73aa-bb04', key: '001c-73aa-bb04', mac: 'aabbccddee02' },
    { hostname: '00:1C:73:AA:BB:05', key: '00:1C:73:AA:BB:05', mac: 'aabbccddee03' }], transit: [] });
  assert.equal(m.edge[0].hostname, 'leaf1');
  assert.equal(m.edge[0].key, 'JPE12345678');
  assert.equal(m.edge[0].keyMasked, undefined);
  assert.equal(m.edge[1].hostname, 'cafe12345678', '이름 ≠ 키 — 장비가 정한 이름이라 가리지 않는다(경로 추적 홉 이름과 같다)');
  assert.equal(m.edge[2].hostname, NET.NAMELESS);
  assert.equal(m.edge[2].keyMasked, true, '4-4-4 하이픈 키도 MAC(LLDP 가림과 같은 표기)');
  assert.equal(m.edge[3].hostname, NET.NAMELESS, '대문자 콜론도');
  assert.equal(NET.nameFromMacKey('', '1588-1234-5678'), false, '십진수 4-4-4(전화 꼴)는 MAC 이 아니다(LLDP 가림과 같은 판정)');
  // 같은 MAC 을 다른 표기로 쓴 이름(반증 NL3) — 대문자 · 구분자 없음 · 앞자리 생략 콜론
  for (const nm of ['00:1C:73:AA:BB:06', '001c73aabb06', '0:1c:73:aa:bb:6', '001c.73aa.bb06']) assert.equal(NET.nameFromMacKey(nm, '00:1c:73:aa:bb:06'), true, nm);
  assert.equal(NET.nameFromMacKey('00:1c:73:aa:bb:07', '00:1c:73:aa:bb:06'), false, '다른 MAC 모양 이름은 장비가 정한 이름');
});

test('③ 경로 추적과 같은 가림 글자 하나', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/cvpPath.js', import.meta.url), 'utf8');
  assert.match(src, /const MASK = MAC_MASK;/, '경로 추적은 위치 찾기의 가림 글자를 그대로 쓴다');
  assert.match(src, /const MAC_LIKE = \{ test: \(v\) => isMacString\(v\) \};/, 'MAC 모양 판정도 하나(cvp.js isMacString)');
  assert.ok(!src.includes("'(이름 없는 장비)'"), '이름 없는 장비 글자도 하나(NAMELESS)');
  assert.match(src, /edge: ends\[0\]\.edge \? endHost\(ends\[0\]\.edge\)/, '경로 추적 끝 장비 이름도 가린다(반증 LM1)');
});

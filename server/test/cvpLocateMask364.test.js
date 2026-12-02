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
let srv; let base;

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
  reg.saveServer({ name: 'CVP-L', host: 'https://10.99.0.61', authMode: 'token', token: 't', agent: '' });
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

test('③ 경로 추적과 같은 가림 글자 하나', () => {
  const src = fs.readFileSync(new URL('../src/routes/api/cvpPath.js', import.meta.url), 'utf8');
  assert.match(src, /const MASK = MAC_MASK;/, '경로 추적은 위치 찾기의 가림 글자를 그대로 쓴다');
});
